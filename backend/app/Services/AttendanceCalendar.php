<?php

namespace App\Services;

use App\Models\AttendanceDay;
use App\Models\Holiday;
use App\Models\User;
use App\Models\WorkSchedule;
use App\Support\AttendancePolicy;
use Carbon\CarbonImmutable;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/**
 * How each day of a period reads for a group of people: present, late, absent, on leave… with the
 * times and minutes behind it. Everything is fetched in a handful of grouped queries, however many
 * people and days, so the monthly sheet of every branch stays one request.
 *
 * Statuses: present, late, missing (came in, never left), absent, leave, leave_pending, permission,
 * holiday, off (not a work day, or before hiring), future (not decided yet).
 */
class AttendanceCalendar
{
    public const STATUSES = ['present', 'late', 'absent', 'leave', 'leave_pending', 'permission', 'holiday', 'off', 'missing', 'future'];

    private const LEAVE_NAMES = ['annual' => 'إجازة سنوية', 'sick' => 'إجازة مرضية', 'other' => 'إجازة'];

    public function __construct(private AttendanceService $svc) {}

    /**
     * @param  Collection<int, User>  $users  with employee loaded
     * @return array<int, list<array>> user_id => one cell per day, oldest first
     */
    public function build(Collection $users, string $from, string $to): array
    {
        $ids = $users->pluck('id')->all();
        $branchIds = $users->pluck('branch_id')->filter()->unique()->values()->all();
        $now = $this->svc->now();
        $today = $now->toDateString();
        $early = AttendancePolicy::value('early_leave_minutes');

        $days = AttendanceDay::whereIn('user_id', $ids)->whereBetween('date', [$from, $to])->get()
            ->groupBy('user_id')->map(fn ($rows) => $rows->keyBy(fn ($d) => $d->date->format('Y-m-d')));
        $schedules = WorkSchedule::withTrashed()->whereIn('branch_id', $branchIds)->orderByDesc('is_default')->orderBy('id')->get();
        $defaults = $schedules->whereNull('deleted_at')->groupBy('branch_id')->map(fn ($s) => $s->first());
        $schedules = $schedules->keyBy('id');
        $shifts = DB::table('employee_shifts')->whereIn('user_id', $ids)->whereBetween('date', [$from, $to])->get()
            ->groupBy('user_id')->map(fn ($rows) => $rows->keyBy('date'));
        $holidays = Holiday::whereBetween('date', [$from, $to])
            ->where(fn ($q) => $q->whereNull('branch_id')->orWhereIn('branch_id', $branchIds))->get()
            ->map(fn ($h) => ['date' => $h->date instanceof \DateTimeInterface ? $h->date->format('Y-m-d') : (string) $h->date, 'branch_id' => $h->branch_id]);
        $leaves = DB::table('leave_days as d')->join('leave_requests as l', 'l.id', '=', 'd.request_id')
            ->whereIn('l.user_id', $ids)->whereBetween('d.date', [$from, $to])->whereIn('l.status', ['approved', 'pending', 'escalated'])
            ->get(['l.user_id', 'd.date', 'l.kind', 'l.status', 'l.from_time', 'l.to_time'])
            ->groupBy('user_id')->map(fn ($rows) => $rows->groupBy('date'));

        $out = [];
        foreach ($users as $user) {
            $base = ($user->employee?->work_schedule_id ? $schedules->get($user->employee->work_schedule_id) : null);
            $base = $base && $base->branch_id === $user->branch_id && ! $base->deleted_at ? $base : $defaults->get($user->branch_id);
            $hired = $user->employee?->hire_date?->format('Y-m-d');
            $cells = [];
            for ($date = CarbonImmutable::parse($from, $this->svc->tz()); $date->toDateString() <= $to; $date = $date->addDay()) {
                $key = $date->toDateString();
                $schedule = $base;
                $rest = false;
                if ($shift = $shifts->get($user->id)?->get($key)) {
                    $rest = (bool) ($shift->is_rest ?? false);
                    $schedule = $this->svc->fromSnapshot($shift->schedule);
                }
                $holiday = $holidays->contains(fn ($h) => $h['date'] === $key && ($h['branch_id'] === null || $h['branch_id'] === $user->branch_id));
                $work = ! $rest && (! $schedule || in_array($date->dayOfWeekIso, $schedule->work_days ?? [], true));
                $day = $days->get($user->id)?->get($key);
                $dayLeaves = collect($leaves->get($user->id)?->get($key) ?? []);
                $permission = $dayLeaves->first(fn ($l) => $l->kind === 'permission' && $l->status === 'approved');
                $leave = $dayLeaves->first(fn ($l) => $l->kind !== 'permission' && $l->status === 'approved');
                $pending = $dayLeaves->first(fn ($l) => $l->kind !== 'permission' && $l->status !== 'approved');

                $in = $day?->check_in ? CarbonImmutable::instance($day->check_in)->setTimezone($this->svc->tz()) : null;
                $outAt = $day?->check_out ? CarbonImmutable::instance($day->check_out)->setTimezone($this->svc->tz()) : null;
                $required = 0;
                $earlyMin = 0;
                if ($schedule && $work && ! $holiday) {
                    $start = $date->setTimeFromTimeString((string) $schedule->start_time);
                    $end = $date->setTimeFromTimeString((string) $schedule->end_time);
                    $end = $end->lessThan($start) ? $end->addDay() : $end;
                    $required = intdiv((int) $start->diffInSeconds($end), 60);
                    $gap = $outAt && $outAt->lessThan($end) ? intdiv((int) $outAt->diffInSeconds($end), 60) : 0;
                    $earlyMin = $gap > $early ? $gap : 0;
                }
                $status = match (true) {
                    $hired && $key < $hired => 'off',
                    (bool) $in => ! $outAt && $key < $today ? 'missing' : ($day->late_minutes > 0 ? 'late' : 'present'),
                    $holiday => 'holiday',
                    (bool) $leave => 'leave',
                    (bool) $pending => 'leave_pending',
                    ! $work => 'off',
                    $key > $today => 'future',
                    $key === $today && ! $this->svc->isAbsent($date, $now, $schedule) => 'future',
                    (bool) $permission => 'permission',
                    default => 'absent',
                };
                $note = match (true) {
                    (bool) $permission => 'إذن '.substr($permission->from_time, 0, 5).'–'.substr($permission->to_time, 0, 5),
                    $status === 'leave' => self::LEAVE_NAMES[$leave->kind] ?? 'إجازة',
                    $status === 'leave_pending' => (self::LEAVE_NAMES[$pending->kind] ?? 'إجازة').' بانتظار القرار',
                    (bool) $day?->manually_edited => 'معدّل يدوياً',
                    default => null,
                };
                $cells[] = [
                    'date' => $key, 'status' => $status,
                    'schedule' => $rest ? 'راحة أسبوعية' : $schedule?->name,
                    'shift' => $required > 0 ? substr((string) $schedule->start_time, 0, 5).'–'.substr((string) $schedule->end_time, 0, 5) : null,
                    'in' => $in?->format('H:i'), 'out' => $outAt?->format('H:i'),
                    // Stored minutes, or straight from the two punches when none were stored (an imported or old day).
                    'worked_min' => (int) ($day?->worked_minutes ?: ($in && $outAt && $outAt->greaterThan($in) ? intdiv((int) $in->diffInSeconds($outAt), 60) : 0)),
                    'required_min' => $required,
                    'late_min' => (int) ($day->late_minutes ?? 0), 'early_min' => $earlyMin,
                    'overtime_min' => (int) ($day->overtime_minutes ?? 0), 'note' => $note,
                ];
            }
            $out[$user->id] = $cells;
        }

        return $out;
    }

    public static function totals(array $cells): array
    {
        $c = collect($cells);

        return [
            'present' => $c->whereIn('status', ['present', 'late', 'missing'])->count(),
            // Late counts every attended day with late minutes, including one left without checking out.
            'late' => $c->whereIn('status', ['present', 'late', 'missing'])->where('late_min', '>', 0)->count(),
            'absent' => $c->where('status', 'absent')->count(),
            'leave' => $c->where('status', 'leave')->count(),
            'permission' => $c->filter(fn ($cell) => str_starts_with((string) $cell['note'], 'إذن'))->count(),
            'missing' => $c->where('status', 'missing')->count(),
            'late_minutes' => (int) $c->sum('late_min'),
            'worked_minutes' => (int) $c->sum('worked_min'),
            'overtime_minutes' => (int) $c->sum('overtime_min'),
        ];
    }
}
