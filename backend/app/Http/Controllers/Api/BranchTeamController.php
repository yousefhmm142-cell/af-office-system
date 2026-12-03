<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AttendanceDay;
use App\Models\Branch;
use App\Models\Task;
use App\Models\User;
use App\Services\AttendanceService;
use App\Support\Access;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** The branch manager's team page: staff, the pages opened to each person, and the branch structure. */
class BranchTeamController extends Controller
{
    public function show(Request $request, AttendanceService $attendance): JsonResponse
    {
        $actor = $request->user();
        $branchId = $actor->branch_id;
        abort_unless($branchId && $actor->role?->key === 'branch_manager'
            && (Access::allowsBranch($actor, 'users.view', $branchId) || Access::allowsBranch($actor, 'permissions.branch_manage', $branchId)), 403);
        $branch = Branch::findOrFail($branchId);
        $today = $attendance->now()->toDateString();

        $users = User::with('role:id,name,key,level', 'employee.department:id,name')->where('branch_id', $branchId)->where('is_active', true)->orderBy('name')->get();
        $ids = $users->modelKeys();
        $days = AttendanceDay::whereIn('user_id', $ids)->where('date', $today)->get()->keyBy('user_id');
        $tasks = DB::table('task_assignees as a')->join('tasks as t', 't.id', '=', 'a.task_id')->whereIn('a.user_id', $ids)
            ->selectRaw("a.user_id, sum(t.status = 'done') done, sum(t.status in ('new','sent','seen','in_progress')) open")->groupBy('a.user_id')->get()->keyBy('user_id');
        $pages = DB::table('branch_page_grants')->join('permissions', 'permissions.id', '=', 'branch_page_grants.permission_id')
            ->where('branch_page_grants.branch_id', $branchId)->whereIn('user_id', $ids)->get(['user_id', 'permissions.key'])->groupBy('user_id');
        $overrides = DB::table('user_permissions')->join('permissions', 'permissions.id', '=', 'user_permissions.permission_id')
            ->whereIn('user_id', $ids)->get(['user_id', 'permissions.key', 'effect', 'scope'])->groupBy('user_id');
        $editable = collect(PermissionController::BRANCH_PAGES)->filter(fn ($l, $k) => Access::allowsBranch($actor, $k, $branchId));

        $people = $users->map(function (User $u) use ($days, $tasks, $pages, $overrides) {
            $d = $days->get($u->id);
            $t = $tasks->get($u->id);

            return [
                'id' => $u->id, 'name' => $u->name, 'username' => $u->username,
                'role' => ['key' => $u->role?->key, 'name' => ['branch_manager' => 'مدير الفرع'][$u->role?->key] ?? $u->role?->name],
                'job_title' => $u->employee?->job_title, 'department' => $u->employee?->department?->only('id', 'name'),
                'status' => $u->employee?->status ?? 'active',
                'today' => $d?->check_in ? ($d->check_out ? 'out' : ($d->late_minutes ? 'late' : 'in')) : 'none',
                'tasks' => ['done' => (int) ($t->done ?? 0), 'open' => (int) ($t->open ?? 0)],
                'pages' => ($pages->get($u->id) ?? collect())->pluck('key')->values(),
                'locked' => ($overrides->get($u->id) ?? collect())->map(fn ($o) => [
                    'key' => $o->key, 'enabled' => $o->effect === 'allow' && in_array($o->scope ?? 'branch', ['branch', 'all'], true),
                ])->values(),
                'is_employee' => $u->role?->key === 'employee',
            ];
        })->values();

        return response()->json([
            'branch' => $branch->only('id', 'name'),
            'summary' => [
                'total' => $people->count(), 'present' => $people->whereIn('today', ['in', 'late', 'out'])->count(),
                'tasks_open' => $people->sum(fn ($p) => $p['tasks']['open']), 'tasks_done' => $people->sum(fn ($p) => $p['tasks']['done']),
            ],
            'pages' => $editable->map(fn ($label, $key) => compact('key', 'label'))->values(),
            'people' => $people,
        ]);
    }
}
