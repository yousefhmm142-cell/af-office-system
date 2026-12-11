<?php

namespace App\Services;

use App\Http\Controllers\Api\AttendanceController;
use App\Http\Controllers\Api\BranchSetupController;
use App\Models\AttendanceDay;
use App\Models\Task;
use Carbon\CarbonImmutable;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

class CommandOperations
{
    public function __construct(private MaintenanceDue $maintenance) {}

    public static function overdueMinutes(Task $task, CarbonImmutable $now): int
    {
        $since = $task->started_at ?? $task->sent_at ?? $task->created_at;

        return (int) $since->diffInMinutes($now) - ($task->expected_minutes ?: config('operations.task_default_minutes'));
    }

    public function build(CarbonImmutable $now, Collection $names, array $off, Collection $board, array $alerts, array $week, AttendanceController $attendance): array
    {
        $ids = $names->keys()->all();
        $generationIds = array_diff($ids, $off['generation']);
        $distributionIds = array_diff($ids, $off['distribution']);
        $taskIds = array_diff($ids, $off['tasks']);
        $today = $now->toDateString();
        $generation = $this->reports('generation_reports', 'report_date', $generationIds, $today);
        $distribution = $this->reports('distribution_sheets', 'sheet_date', $distributionIds, $today);
        $equipment = DB::table('generation_generators')->whereIn('branch_id', $generationIds)->where('is_active', true)->get()->groupBy('branch_id');
        $zones = DB::table('distribution_zones')->whereIn('branch_id', $distributionIds)->where('is_active', true)
            ->selectRaw('branch_id, count(*) as total')->groupBy('branch_id')->pluck('total', 'branch_id');
        $from = $now->subDays(13)->toDateString();
        $daily = $this->daily($generationIds, $distributionIds, $equipment, $from, $today);
        $regional = collect($generationIds)->map(fn ($id) => $this->branchPulse(
            $id, $names[$id], $now, $generation->get($id, collect()), $distribution->get($id, collect()),
            $equipment->get($id, collect()), (int) ($zones[$id] ?? 0), in_array($id, $distributionIds, true)
        ) + [
            'series' => array_map(fn (array $day) => ['date' => $day['date'], 'generation' => $day['generation'], 'distribution' => $day['distribution']],
                $this->days($daily->get($id, []), $from, $today)),
            'units' => self::UNITS,
        ])->values();

        $open = Task::whereIn('branch_id', $taskIds)->whereIn('status', Task::OPEN)->with('assignees:id,name', 'zone:id,name')->get();
        $finished = Task::whereIn('branch_id', $taskIds)->where('status', 'done')->whereBetween('completed_at', [
            $now->subDays(13)->startOfDay()->utc(), $now->endOfDay()->utc(),
        ])->get();
        $todayDone = $finished->filter(fn (Task $t) => $t->completed_at->copy()->timezone($now->timezone)->toDateString() === $today);
        $late = $open->filter(fn (Task $t) => self::overdueMinutes($t, $now) > 0);
        $inProgress = $open->where('status', 'in_progress');
        $present = $board->except($off['attendance'])->flatten(1)->whereIn('state', ['present', 'late'])->pluck('user.id');
        $inField = $inProgress->flatMap(fn (Task $t) => $t->assignees->pluck('id'))->unique()->intersect($present)->count();
        $tasks = $this->taskBrief($names->only($taskIds), $open, $todayDone, $late, $present);
        $exceptions = $this->exceptions($now, array_values(array_diff($ids, $off['attendance'])), $attendance, $alerts, $inField);
        $pending = collect(['generation' => $generation, 'distribution' => $distribution])->flatMap(
            fn (Collection $reports, string $module) => $reports->flatten(1)->where('status', 'submitted')
                ->map(fn ($report) => ['module' => $module, 'branch_id' => $report['branch_id'], 'branch' => $names[$report['branch_id']], 'date' => $report['date'],
                    'metrics' => $module === 'generation'
                        ? ['استهلاك الوقود (لتر)' => $this->fuel($report, 'consumption'), 'مولدات عملت' => collect($report['figures']['generators'] ?? [])->whereStrict('didRun', true)->count()]
                        : ['مناطق غُذّيت' => collect($report['figures']['zones'] ?? [])->whereStrict('supplied', true)->count(), 'متوسط ساعات التغذية' => $this->supply($report)]])
        )->sortByDesc('date')->values();

        return [
            'generation' => $regional, 'tasks' => $tasks, 'exceptions' => $exceptions,
            'pending_reports' => $pending, 'health' => $this->health($regional, $late->count(), $board->except($off['attendance'])->flatten(1)),
            'trends' => $this->trends($now, $generationIds, $generation, $distribution, $equipment, $finished, $week),
            'thresholds' => ['safe_load' => config('operations.safe_load_pct'), 'fuel_critical' => config('operations.fuel_critical_days'), 'fuel_watch' => config('operations.fuel_watch_days')],
        ];
    }

    /** Both lines are estimated energy: average recorded load × running hours × power factor. */
    public const UNITS = ['generation' => 'ك.و.س', 'distribution' => 'ك.و.س'];

    /**
     * One row per branch and day from submitted or approved reports only: estimated energy generated
     * and distributed, diesel used and the day's peak load. Two queries for every branch together.
     *
     * @return Collection<int, array<string, array>> branch_id => date => figures
     */
    public function daily(array $generationIds, array $distributionIds, Collection $equipment, string $from, string $to): Collection
    {
        $rows = fn (string $table, string $column, array $ids) => DB::table($table)->whereIn('branch_id', $ids)
            ->whereBetween($column, [$from, $to])->whereIn('status', ['submitted', 'approved'])
            ->get(['branch_id', "$column as date", 'figures'])
            ->map(fn ($row) => ['branch_id' => (int) $row->branch_id, 'date' => (string) $row->date, 'figures' => json_decode($row->figures, true) ?? []]);
        $out = [];
        foreach ($rows('generation_reports', 'report_date', $generationIds) as $report) {
            $energy = collect($report['figures']['generators'] ?? [])->sum(fn ($log) => ($log['didRun'] ?? false)
                ? $this->energy($log['loads'] ?? [], $log['loadUnit'] ?? 'A', $log['runHours'] ?? $this->hours($log['runs'] ?? [])) : 0);
            $out[$report['branch_id']][$report['date']] = [
                'generation' => round($energy), 'fuel_liters' => round($this->fuel($report, 'consumption'), 1),
                'peak_load_pct' => $this->peak($report, $equipment->get($report['branch_id'], collect()))['peak_pct'],
            ];
        }
        foreach ($rows('distribution_sheets', 'sheet_date', $distributionIds) as $sheet) {
            $energy = collect($sheet['figures']['zones'] ?? [])->sum(fn ($zone) => ($zone['supplied'] ?? false)
                ? collect($zone['runs'] ?? [])->sum(fn ($run) => $this->energy($run['loads'] ?? [], $run['loadUnit'] ?? 'A', $this->hours([$run]))) : 0);
            $out[$sheet['branch_id']][$sheet['date']]['distribution'] = round($energy);
        }

        return collect($out);
    }

    /** Fills every day from $from to $to, oldest first; a day without a report is null. */
    public function days(array $byDate, string $from, string $to): array
    {
        $days = [];
        for ($day = CarbonImmutable::parse($from); $day->toDateString() <= $to; $day = $day->addDay()) {
            $date = $day->toDateString();
            $days[] = ['date' => $date] + array_replace(
                ['generation' => null, 'distribution' => null, 'fuel_liters' => null, 'peak_load_pct' => null], $byDate[$date] ?? []);
        }

        return $days;
    }

    /** kWh from three readings: amps on a 400 V three-phase line (or kW as written) × hours × power factor. */
    private function energy(array $loads, string $unit, ?float $hours): float
    {
        $loads = array_filter($loads, 'is_numeric');
        if (! $loads || ! $hours) {
            return 0;
        }
        $avg = array_sum($loads) / count($loads);
        $kw = $unit === 'kW' ? $avg : sqrt(3) * config('operations.volts') / 1000 * $avg * config('operations.power_factor');

        return $kw * $hours;
    }

    private function hours(array $runs): ?float
    {
        $clock = fn (string $time) => (int) substr($time, 0, 2) * 60 + (int) substr($time, 3, 2);
        $minutes = collect($runs)->filter(fn ($run) => ($run['start'] ?? '') !== '' && ($run['end'] ?? '') !== '')
            ->sum(fn ($run) => ($clock($run['end']) - $clock($run['start']) + 1440) % 1440);

        return $minutes ? $minutes / 60 : null;
    }

    private function reports(string $table, string $dateColumn, array $ids, string $today): Collection
    {
        return DB::table($table)->whereIn('branch_id', $ids)->where($dateColumn, '<=', $today)
            ->where(fn ($query) => $query->whereIn('status', ['submitted', 'approved', 'returned'])->orWhere($dateColumn, $today))
            ->orderByDesc($dateColumn)->get(['branch_id', "$dateColumn as date", 'status', 'figures'])
            ->map(fn ($row) => ['branch_id' => $row->branch_id, 'date' => $row->date, 'status' => $row->status, 'figures' => json_decode($row->figures, true) ?? []])
            ->groupBy('branch_id');
    }

    private function branchPulse(int $id, string $name, CarbonImmutable $now, Collection $reports, Collection $sheets, Collection $equipment, int $zones, bool $distributionEnabled): array
    {
        $date = $now->toDateString();
        $today = $reports->firstWhere('date', $date);
        $submitted = $this->submitted($reports);
        $latest = $submitted->first();
        $daily = $submitted->take(config('operations.baseline_reports'))->avg(fn ($r) => $this->fuel($r, 'consumption'));
        $litres = $latest ? $this->fuel($latest, 'closingBalance') : null;
        $days = $daily > 0 ? $litres / $daily : null;
        $running = collect($latest['figures']['generators'] ?? [])->whereStrict('didRun', true)
            ->whereIn('generatorId', $equipment->pluck('id'))->count();
        $plan = BranchSetupController::plan($id);
        $due = $equipment->filter(fn ($generator) => collect($this->maintenance->schedule($generator->id, $reports->where('status', '!=', 'draft'), $plan, $now))->contains('state', 'due'))->count();
        $load = $this->peak($latest, $equipment);
        $sheet = $sheets->firstWhere('date', $date);
        $anomalies = $this->anomalies($date, $reports, $sheets, $equipment);
        if (! $today && $now->hour >= config('operations.report_due_hour')) {
            $anomalies[] = ['kind' => 'report_late', 'text' => 'تأخر تقرير التوليد اليوم'];
        }

        return [
            'branch_id' => $id, 'branch' => $name, 'report' => $today['status'] ?? 'none',
            'generators' => ['total' => $equipment->count(), 'running' => $latest ? $running : null, 'stopped' => $latest ? $equipment->count() - $running : null, 'maintenance_due' => $due],
            'fuel' => ['litres' => $litres, 'daily_use' => $daily === null ? null : round($daily, 1), 'days_left' => $days === null ? null : round($days, 1),
                'critical' => $days !== null && $days < config('operations.fuel_critical_days'), 'as_of' => $latest['date'] ?? null],
            'load' => $load + ['over_safe' => $load['peak_pct'] !== null && $load['peak_pct'] >= config('operations.safe_load_pct')],
            'distribution' => ['enabled' => $distributionEnabled, 'report' => $sheet['status'] ?? 'none', 'zones_total' => $zones,
                'zones_supplied' => $sheet ? collect($sheet['figures']['zones'] ?? [])->whereStrict('supplied', true)->count() : null,
                'supply_hours_avg' => $this->supply($sheet)],
            'anomalies' => $anomalies,
        ];
    }

    private function submitted(Collection $reports): Collection
    {
        return $reports->whereIn('status', ['submitted', 'approved']);
    }

    private function fuel(array $report, string $field): float
    {
        return collect($report['figures']['fuel'] ?? [])->sum($field);
    }

    private function supply(?array $sheet): ?float
    {
        $hours = collect($sheet['figures']['zones'] ?? [])->avg(fn ($zone) => ($zone['supplied'] ?? false) ? ($zone['supplyHours'] ?? null) : 0);

        return $hours === null ? null : round($hours, 1);
    }

    public function peak(?array $report, Collection $equipment): array
    {
        $best = ['peak_pct' => null, 'worst_generator' => null];
        $generators = $equipment->keyBy('id');
        foreach ($report['figures']['generators'] ?? [] as $log) {
            $generator = $generators->get($log['generatorId']);
            $loads = array_filter($log['loads'] ?? [], 'is_numeric');
            if (! $generator || $generator->capacity_kva <= 0 || ! $loads || ($log['loadUnit'] ?? 'A') !== 'A') {
                continue;
            }
            $pct = (int) round(sqrt(3) * config('operations.volts') / 1000 * max($loads) / $generator->capacity_kva * 100);
            if ($best['peak_pct'] === null || $pct > $best['peak_pct']) {
                $best = ['peak_pct' => $pct, 'worst_generator' => $generator->name];
            }
        }

        return $best;
    }

    private function anomalies(string $date, Collection $reports, Collection $sheets, Collection $equipment): array
    {
        $anomalies = [];
        $reports = $this->submitted($reports);
        $sheets = $this->submitted($sheets);
        $latest = $reports->firstWhere('date', $date);
        $limit = config('operations.baseline_reports');
        if ($latest) {
            $prior = $reports->where('date', '<', $date)->take($limit);
            $fuel = $prior->avg(fn ($r) => $this->fuel($r, 'consumption'));
            $use = $this->fuel($latest, 'consumption');
            if ($fuel > 0 && $use > $fuel * config('operations.fuel_jump')) {
                $delta = round(($use / $fuel - 1) * 100);
                $anomalies[] = ['kind' => 'fuel_jump', 'text' => "استهلاك الوقود أعلى من المعتاد بـ {$delta}%"];
            }
            $peak = $prior->avg(fn ($r) => $this->peak($r, $equipment)['peak_pct']);
            if ($peak > 0 && $this->peak($latest, $equipment)['peak_pct'] > $peak * config('operations.load_jump')) {
                $anomalies[] = ['kind' => 'load_jump', 'text' => 'قفزة في الأحمال'];
            }
        }
        $hours = $this->supply($sheets->firstWhere('date', $date));
        $baseline = $sheets->where('date', '<', $date)->take($limit)->avg(fn ($s) => $this->supply($s));
        if ($hours !== null && $baseline > 0 && $hours < $baseline * config('operations.supply_drop')) {
            $anomalies[] = ['kind' => 'supply_drop', 'text' => 'انخفاض ساعات التغذية'];
        }

        return $anomalies;
    }

    private function taskBrief(Collection $names, Collection $open, Collection $done, Collection $late, Collection $present): array
    {
        $counts = function (Collection $open, Collection $done, Collection $late): array {
            $progress = $open->where('status', 'in_progress');
            $activeLate = $late->where('status', 'in_progress')->count();

            return ['open' => $open->count(), 'in_progress' => $progress->count(), 'done_today' => $done->count(), 'overdue' => $late->count(),
                'segments' => ['done' => $done->count(), 'active' => $progress->count() - $activeLate,
                    'waiting' => $open->count() - $progress->count() - ($late->count() - $activeLate), 'late' => $late->count()]];
        };
        $totals = $counts($open, $done, $late);
        $byBranch = $names->map(fn ($name, $id) => ['branch' => $name, 'branch_id' => $id]
            + $counts($open->where('branch_id', $id), $done->where('branch_id', $id), $late->where('branch_id', $id)))->values();
        $assigned = $open->flatMap(fn (Task $task) => $task->assignees->unique('id'))->groupBy('id');
        $loads = $assigned->map(fn ($people) => $people->count())->sortDesc();
        $busiest = $loads->keys()->first();
        $technicians = DB::table('task_assignees')->join('tasks', 'tasks.id', '=', 'task_assignees.task_id')
            ->whereIn('tasks.branch_id', $names->keys())->whereIn('task_assignees.user_id', $present)
            ->distinct()->pluck('task_assignees.user_id');
        $knownFieldWorkers = DB::table('employees')->join('users', 'users.id', '=', 'employees.user_id')
            ->whereIn('users.branch_id', $names->keys())->whereIn('users.id', $present)
            ->where('job_title', 'like', '%فني%')->pluck('users.id');
        $idle = $technicians->merge($knownFieldWorkers)->unique()->diff($assigned->keys())->count();
        $average = $loads->sum() / max(1, $loads->count() + $idle);
        $hot = $open->whereNotNull('zone_id')->groupBy('zone_id')->sortByDesc(fn ($group) => $group->count())->first();

        return [
            'totals' => $totals, 'by_branch' => $byBranch,
            'load' => ['busiest' => $busiest === null ? null : ['name' => $assigned[$busiest]->first()->name, 'open' => $loads[$busiest]],
                'idle_technicians' => $idle, 'max_per_person' => $loads->first() ?? 0, 'avg_per_person' => round($average, 1)],
            'hotspot' => $hot && $hot->count() >= config('operations.hotspot_min_tasks') && $hot->first()->zone
                ? ['zone' => $hot->first()->zone->name, 'open' => $hot->count()] : null,
        ];
    }

    private function exceptions(CarbonImmutable $now, array $ids, AttendanceController $attendance, array $alerts, int $inField): array
    {
        $today = $now->toDateString();
        $span = config('operations.exception_days');
        $days = AttendanceDay::whereIn('branch_id', $ids)->whereBetween('date', [
            $now->subDays($span - 1)->toDateString(), $today,
        ])->where(fn ($query) => $query->whereNotNull('check_in')->orWhereNotNull('check_out'))->get()->groupBy(fn ($day) => $day->date->toDateString());
        $people = [];
        $boards = $attendance->boardRowsFor($ids, $days->keys()->map(fn ($date) => (string) $date)->all());
        foreach ($days as $date => $logs) {
            $rows = $boards[(string) $date]->flatten(1)->keyBy('user.id');
            foreach ($logs as $log) {
                $row = $rows->get($log->user_id);
                if (! $row) {
                    continue;
                }
                $person = $row['user'];
                $kind = null;
                if (! $log->check_out && $date < $today) {
                    $kind = 'incomplete';
                } elseif ($log->check_out && $row['schedule']) {
                    [$start, $end] = explode('–', $row['schedule']);
                    $expected = CarbonImmutable::parse("$date $end", $now->timezone);
                    if ($end < $start) {
                        $expected = $expected->addDay();
                    }
                    if ($log->check_out->lessThan($expected->subMinutes(\App\Support\AttendancePolicy::value('early_leave_minutes')))) {
                        $kind = 'early';
                    }
                }
                if ($kind) {
                    $people[$kind][$person['id']] ??= ['user_id' => $person['id'], 'name' => $person['name'], 'times' => 0];
                    $people[$kind][$person['id']]['times']++;
                }
            }
        }
        $group = function ($rows): array {
            $list = collect($rows)->sortByDesc('times');

            return ['total' => $list->count(), 'people' => $list->take(config('operations.visible_exceptions'))->values()];
        };

        return ['late_repeat' => $group($alerts['late_repeat']), 'early' => $group($people['early'] ?? []),
            'incomplete' => $group($people['incomplete'] ?? []), 'absent_streak' => $group($alerts['absent_streak']), 'in_field' => $inField];
    }

    private function trends(CarbonImmutable $now, array $ids, Collection $generation, Collection $distribution, Collection $equipment, Collection $done, array $week): array
    {
        $span = config('operations.baseline_reports');
        $period = function (CarbonImmutable $end, array $attendance) use ($ids, $generation, $distribution, $equipment, $done, $span): array {
            $start = $end->subDays($span - 1);
            $reported = $steady = 0;
            foreach ($ids as $id) {
                $reports = $generation->get($id, collect());
                $sheets = $distribution->get($id, collect());
                $generators = $equipment->get($id, collect());
                foreach ($this->submitted($reports)->whereBetween('date', [$start->toDateString(), $end->toDateString()]) as $report) {
                    $reported++;
                    if (! $this->anomalies($report['date'], $reports, $sheets, $generators)) {
                        $steady++;
                    }
                }
            }
            $average = $done->filter(fn (Task $task) => $task->started_at && $task->completed_at->betweenIncluded($start->startOfDay(), $end->endOfDay()))
                ->avg(fn (Task $task) => $task->started_at->diffInMinutes($task->completed_at));

            return ['attendance_on_time' => $attendance['on_time'], 'task_close_minutes' => $average === null ? null : round($average),
                'generation_stability' => $ids ? round(100 * $reported / ($span * count($ids)), 1) : null,
                'anomaly_free' => $reported ? round(100 * $steady / $reported, 1) : null];
        };

        return ['this' => $period($now, $week['this']), 'last' => $period($now->subDays($span), $week['last'])];
    }

    private function health(Collection $branches, int $late, Collection $attendance): array
    {
        $rules = config('operations.health');
        $reasons = [];
        $fuel = $branches->filter(fn ($b) => $b['fuel']['critical']);
        foreach ($fuel as $row) {
            $reasons[] = "فرع {$row['branch']}: الوقود يكفي {$row['fuel']['days_left']} يوم";
        }
        $load = $branches->filter(fn ($b) => $b['load']['over_safe']);
        foreach ($load as $row) {
            $reasons[] = "فرع {$row['branch']}: حمل {$row['load']['worst_generator']} بلغ {$row['load']['peak_pct']}%";
        }
        if ($late) {
            $reasons[] = "{$late} مهمة ميدانية متأخرة";
        }
        $expected = $attendance->whereNotIn('state', ['off', 'leave'])->count();
        $missing = $expected ? 100 * (1 - $attendance->whereIn('state', ['present', 'late', 'left'])->count() / $expected) : 0;
        if ($missing > 0) {
            $reasons[] = 'نسبة الحضور اليوم '.round(100 - $missing).'%';
        }
        $lateReports = $branches->filter(fn ($branch) => collect($branch['anomalies'])->contains('kind', 'report_late'));
        foreach ($lateReports as $row) {
            $reasons[] = "فرع {$row['branch']}: لم يصل تقرير التوليد اليوم";
        }
        $deduct = fn (string $key, float $amount) => min($rules[$key][1], $rules[$key][0] * $amount);
        $score = (int) round(max(0, 100 - $deduct('fuel', $fuel->count()) - $deduct('load', $load->count())
            - $deduct('tasks', $late) - $deduct('attendance', $missing) - $deduct('reports', $lateReports->count())));

        return ['score' => $score, 'level' => $score >= $rules['stable'] ? 'stable' : ($score >= $rules['watch'] ? 'watch' : 'act'), 'reasons' => $reasons];
    }
}
