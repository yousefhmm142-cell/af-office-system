<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Branch;
use App\Models\Role;
use App\Models\User;
use App\Support\Access;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** The organisation chart and the quick search, both limited to what the viewer may already see. */
class DirectoryController extends Controller
{
    public function orgChart(Request $request): JsonResponse
    {
        $actor = $request->user();
        $scope = Access::scope($actor, 'employees.view');
        abort_unless(in_array($scope, ['branch', 'all'], true), 403, 'ليست لديك صلاحية على الهيكل التنظيمي.');
        $people = User::where('is_active', true)->with('employee.department:id,name', 'role:id,key,name')
            ->when($scope === 'branch', fn ($q) => $q->where('branch_id', $actor->branch_id))->orderBy('name')->get();
        $branches = Branch::where('is_active', true)->when($scope === 'branch', fn ($q) => $q->whereKey($actor->branch_id))->orderBy('name')->get(['id', 'name', 'manager_user_id']);
        $person = fn (User $u) => [
            'id' => $u->id, 'name' => $u->name, 'job' => $u->employee?->job_title ?? $u->role?->name,
            'avatar_url' => $u->employee?->avatar_path ? "/api/employees/{$u->id}/avatar" : null,
            'status' => $u->employee?->status ?? 'active',
        ];

        return response()->json([
            'name' => 'الإدارة العامة',
            'people' => $scope === 'all' ? $people->whereNull('branch_id')->whereIn('role.key', [Role::SUPER_ADMIN, Role::MANAGEMENT, Role::HR, Role::FINANCE])
                ->sortByDesc(fn ($u) => $u->role?->level)->map($person)->values() : [],
            'branches' => $branches->map(function (Branch $b) use ($people, $person) {
                $staff = $people->where('branch_id', $b->id);
                $manager = $staff->firstWhere('id', $b->manager_user_id) ?? $staff->firstWhere('role.key', Role::BRANCH_MANAGER);

                return [
                    'id' => $b->id, 'name' => $b->name, 'manager' => $manager ? $person($manager) : null,
                    'departments' => $staff->reject(fn ($u) => $u->id === $manager?->id)
                        ->groupBy(fn ($u) => $u->employee?->department_id ?? 0)
                        ->map(fn ($group, $id) => ['id' => $id ?: null, 'name' => $group->first()->employee?->department?->name ?? 'بلا قسم', 'employees' => $group->map($person)->values()])
                        ->sortBy(fn ($d) => $d['id'] === null ? PHP_INT_MAX : $d['name'])->values(),
                ];
            })->values(),
        ]);
    }

    public function search(Request $request): JsonResponse
    {
        $actor = $request->user();
        $q = trim($request->validate(['q' => ['required', 'string', 'min:2', 'max:60']])['q']);
        $like = '%'.str_replace(['%', '_'], ['\%', '\_'], $q).'%';
        $result = ['employees' => [], 'branches' => [], 'tasks' => [], 'messages' => []];

        $people = Access::scope($actor, 'employees.view') ?? Access::scope($actor, 'users.view');
        if (in_array($people, ['branch', 'all'], true)) {
            $result['employees'] = User::with('branch:id,name')->where(fn ($w) => $w->where('name', 'like', $like)->orWhere('username', 'like', $like))
                ->when($people === 'branch', fn ($w) => $w->where('branch_id', $actor->branch_id))->orderBy('name')->limit(6)->get()
                ->map(fn ($u) => ['id' => $u->id, 'name' => $u->name, 'code' => $u->username, 'branch' => $u->branch?->name]);
        }
        $branches = Access::scope($actor, 'branches.view');
        if (in_array($branches, ['branch', 'all'], true)) {
            $result['branches'] = Branch::where('name', 'like', $like)->when($branches === 'branch', fn ($w) => $w->whereKey($actor->branch_id))
                ->orderBy('name')->limit(6)->get(['id', 'name']);
        }
        $tasks = Access::scope($actor, 'tasks.view') ?? Access::scope($actor, 'tasks.manage');
        if (in_array($tasks, ['branch', 'all'], true)) {
            $result['tasks'] = DB::table('tasks as t')->join('task_types as y', 'y.id', '=', 't.task_type_id')->join('branches as b', 'b.id', '=', 't.branch_id')
                ->when($tasks === 'branch', fn ($w) => $w->where('t.branch_id', $actor->branch_id))
                ->where(fn ($w) => $w->where('t.subscriber_name', 'like', $like)->orWhere('t.details', 'like', $like)
                    ->when(ctype_digit($q), fn ($n) => $n->orWhere('t.number', (int) $q)))
                ->orderByDesc('t.id')->limit(6)->get(['t.id', 't.number', 't.status', 't.subscriber_name', 'y.name as type', 'b.name as branch']);
        }
        $result['messages'] = DB::table('messages as m')->join('users as s', 's.id', '=', 'm.sender_id')
            ->where(fn ($w) => $w->where('m.sender_id', $actor->id)
                ->orWhereExists(fn ($r) => $r->from('message_recipients as r')->whereColumn('r.message_id', 'm.id')->where('r.user_id', $actor->id)))
            ->where(fn ($w) => $w->where('m.subject', 'like', $like)->orWhere('m.body', 'like', $like))
            ->orderByDesc('m.id')->limit(6)->get(['m.id', 'm.subject', 's.name as from', 'm.created_at'])
            ->map(fn ($m) => ['id' => $m->id, 'subject' => $m->subject, 'from' => $m->from, 'at' => CarbonImmutable::parse($m->created_at)->toIso8601String()]);

        return response()->json($result);
    }
}
