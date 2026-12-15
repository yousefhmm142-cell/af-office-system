<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Services\AttendanceService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** The general manager's view of how employees and technicians performed over a period. */
class StaffPerformanceController extends Controller
{
    public function __invoke(Request $request, AttendanceService $svc): JsonResponse
    {
        abort_unless(in_array($request->user()->role?->key, ['management', 'super_admin', 'hr'], true), 403, 'ليست لديك صلاحية.');
        $days = $request->validate(['days' => ['nullable', 'integer', 'between:7,90']])['days'] ?? 30;
        $to = $svc->now()->toDateString();
        $from = $svc->now()->subDays($days - 1)->toDateString();

        $users = User::with('role:id,key', 'branch:id,name', 'employee:id,user_id,job_title')->where('is_active', true)->whereNotNull('branch_id')
            ->whereHas('role', fn ($q) => $q->whereIn('key', ['employee', 'branch_manager']))->get();
        $ids = $users->modelKeys();

        $tasks = DB::table('task_assignees as a')->join('tasks as t', 't.id', '=', 'a.task_id')->whereIn('a.user_id', $ids)
            ->whereRaw('date(coalesce(t.completed_at, t.created_at)) between ? and ?', [$from, $to])
            ->selectRaw("a.user_id, sum(t.status = 'done') done, sum(t.status in ('new','sent','seen','in_progress')) open, sum(t.status = 'cancelled') cancelled,
                avg(case when t.status = 'done' and t.started_at is not null then timestampdiff(minute, t.started_at, t.completed_at) end) avg_min")
            ->groupBy('a.user_id')->get()->keyBy('user_id');
        $att = DB::table('attendance_days')->whereIn('user_id', $ids)->whereBetween('date', [$from, $to])->whereNotNull('check_in')
            ->selectRaw('user_id, count(*) present, sum(late_minutes > 0) late')->groupBy('user_id')->get()->keyBy('user_id');

        $rows = $users->map(function (User $u) use ($tasks, $att) {
            $t = $tasks->get($u->id);
            $a = $att->get($u->id);
            $done = (int) ($t->done ?? 0);
            $open = (int) ($t->open ?? 0);

            return [
                'id' => $u->id, 'name' => $u->name, 'branch' => $u->branch?->name, 'branch_id' => $u->branch_id, 'job_title' => $u->employee?->job_title,
                'technician' => str_contains((string) $u->employee?->job_title, 'فني'),
                'tasks_done' => $done, 'tasks_open' => $open, 'tasks_cancelled' => (int) ($t->cancelled ?? 0),
                'avg_minutes' => $t && $t->avg_min !== null ? (int) round($t->avg_min) : null,
                'present_days' => (int) ($a->present ?? 0), 'late_days' => (int) ($a->late ?? 0),
            ];
        })->filter(fn ($r) => $r['tasks_done'] + $r['tasks_open'] + $r['tasks_cancelled'] + $r['present_days'] > 0)
            ->sortByDesc(fn ($r) => [$r['tasks_done'], $r['present_days']])->values();

        $group = fn ($set) => ['count' => $set->count(), 'tasks_done' => $set->sum('tasks_done'), 'tasks_open' => $set->sum('tasks_open'),
            'present_days' => $set->sum('present_days'), 'late_days' => $set->sum('late_days')];

        return response()->json([
            'from' => $from, 'to' => $to, 'days' => $days,
            'technicians' => $group($rows->where('technician', true)), 'employees' => $group($rows->where('technician', false)),
            'people' => $rows,
        ]);
    }
}
