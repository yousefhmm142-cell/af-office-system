<?php

namespace App\Console\Commands;

use App\Http\Controllers\Api\AttendanceController;
use App\Models\Branch;
use App\Models\BranchModule;
use App\Models\Task;
use App\Services\AttendanceService;
use App\Services\CommandOperations;
use App\Support\Notify;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * What no single action announces: a report that did not arrive in time, many absences in a branch,
 * tasks running late. Runs every quarter hour; each notice is sent once (by its dedupe key).
 */
class NotifyScan extends Command
{
    protected $signature = 'app:notify-scan';

    protected $description = 'إشعارات التأخر والغياب الجماعي والمهام المتأخرة';

    public function handle(AttendanceService $svc, AttendanceController $attendance): int
    {
        $now = $svc->now();
        $today = $now->toDateString();
        $branches = Branch::where('is_active', true)->get(['id', 'name']);
        $off = fn (string $module) => BranchModule::where('module', $module)->where('is_enabled', false)->pluck('branch_id')->all();
        $sent = 0;

        if ($now->hour >= config('operations.report_due_hour')) {
            foreach (['generation' => ['generation_reports', 'report_date', 'تقرير التوليد'], 'distribution' => ['distribution_sheets', 'sheet_date', 'كشف التوزيع']] as $module => [$table, $column, $label]) {
                $done = DB::table($table)->where($column, $today)->whereIn('status', ['submitted', 'approved'])->pluck('branch_id')->all();
                foreach ($branches->whereNotIn('id', [...$done, ...$off($module)]) as $branch) {
                    $sent += Notify::event('report.late', ['title' => "تأخر {$label} اليوم: {$branch->name}", 'link' => "/{$module}",
                        'dedupe' => "report.late:{$module}:{$branch->id}:{$today}"], $branch->id, 'important');
                }
            }
        }

        $ids = $branches->pluck('id')->diff($off('attendance'))->values()->all();
        foreach ($attendance->boardRows($ids, $today) as $branchId => $rows) {
            $expected = $rows->whereNotIn('state', ['off', 'leave'])->count();
            $absent = $rows->where('state', 'absent')->count();
            if ($expected >= 4 && $absent / $expected >= 0.3) {
                $sent += Notify::event('attendance.mass_absence', ['title' => 'غياب واسع في '.$branches->firstWhere('id', $branchId)->name.": {$absent} من {$expected}",
                    'link' => '/attendance', 'dedupe' => "mass_absence:{$branchId}:{$today}"], $branchId, 'important');
            }
        }

        Task::whereIn('status', Task::OPEN)->whereIn('branch_id', $branches->pluck('id')->diff($off('tasks')))->with('type:id,name')->get()
            ->filter(fn (Task $task) => CommandOperations::overdueMinutes($task, $now) > 0)
            ->each(function (Task $task) use (&$sent) {
                $sent += Notify::event('task.overdue', ['title' => "مهمة متأخرة رقم {$task->number}: ".($task->type?->name ?? ''), 'link' => '/tasks',
                    'dedupe' => "task.overdue:{$task->id}"], $task->branch_id);
            });

        $this->line("أُرسل {$sent} إشعاراً.");

        return self::SUCCESS;
    }
}
