<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Http\Present;
use App\Models\AttendanceDay;
use App\Models\AttendanceEdit;
use App\Models\AttendancePunch;
use App\Models\Branch;
use App\Models\BranchModule;
use App\Models\Holiday;
use App\Models\User;
use App\Models\WorkSchedule;
use App\Services\AttendanceCalendar;
use App\Services\AttendanceService;
use App\Support\Access;
use App\Support\Audit;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

class AttendanceController extends Controller
{
    public function __construct(private AttendanceService $svc) {}

    /** The in-app button or a QR scan. Always answers 200 with a status, so a phone queue can tell «retry» from «refused». */
    public function punch(Request $request): JsonResponse
    {
        $data = $request->validate([
            'method' => ['required', Rule::in(['qr', 'app'])],
            'code' => ['required_if:method,qr', 'nullable', 'string', 'max:64'],
            'lat' => ['nullable', 'numeric', 'between:-90,90'],
            'lng' => ['nullable', 'numeric', 'between:-180,180'],
            'acc' => ['nullable', 'numeric', 'min:0', 'max:100000'],
            'device_time' => ['nullable', 'date'],
            'offline' => ['sometimes', 'boolean'],
            'uuid' => ['nullable', 'uuid'],
            'peek' => ['sometimes', 'boolean'],
        ]);
        $res = $this->svc->punch($request->user(), $data + ['ip' => $request->ip()]);

        return response()->json([
            'ok' => in_array($res['status'], ['in', 'out', 'duplicate'], true),
            'status' => $res['status'],
            'message' => $res['message'],
            'wait_until' => $res['wait_until'] ?? null,
            'day' => $res['day'] ? $this->day($res['day']) : null,
        ]);
    }

    /** My month: days, totals, and what the button does now. */
    public function me(Request $request): JsonResponse
    {
        $user = $request->user();
        $month = $request->validate(['month' => ['nullable', 'date_format:Y-m']])['month'] ?? $this->svc->now()->format('Y-m');
        [$from, $to] = $this->monthRange($month);
        $days = AttendanceDay::where('user_id', $user->id)->whereBetween('date', [$from, $to])->orderByDesc('date')->get();
        $next = $this->svc->punch($user, ['method' => 'app', 'peek' => true]);
        $schedule = $this->svc->scheduleFor($user);

        return response()->json([
            'month' => $month,
            'today' => $this->svc->now()->toDateString(),
            'next' => ['status' => $next['status'], 'message' => $next['message'], 'wait_until' => $next['wait_until'] ?? null],
            'is_work_day' => ! $schedule || $this->svc->isWorkDay($schedule, $this->svc->now(), $user->branch_id),
            'today_day' => $next['day'] ? $this->day($next['day']) : null,
            'schedule' => $schedule ? Present::schedule($schedule) : null,
            'days' => $days->map(fn ($d) => $this->day($d)),
            'totals' => $this->totals($days),
            // The last ten scans or entries, and every day of the month read against the schedule.
            'recent_punches' => AttendancePunch::where('user_id', $user->id)->with('point:id,name')->latest('at')->limit(10)->get()
                ->map(fn (AttendancePunch $p) => ['at' => $p->at->toIso8601String(), 'kind' => $p->kind, 'source' => $p->recorded_offline ? 'offline' : $p->method, 'point' => $p->point?->name]),
            'summary' => $user->employee ? app(AttendanceCalendar::class)->build(collect([$user]), $from, $to)[$user->id] : [],
        ]);
    }

    /**
     * The monthly sheet: one row per person, one cell per day, for every branch the viewer may see.
     * Filters: branch, department and a name or username search.
     */
    public function matrix(Request $request, AttendanceCalendar $calendar): JsonResponse
    {
        $actor = $request->user();
        $data = $request->validate([
            'month' => ['required', 'date_format:Y-m'],
            'branch_id' => ['nullable', 'integer'],
            'department_id' => ['nullable', 'integer'],
            'q' => ['nullable', 'string', 'max:60'],
        ]);
        $scope = Access::scope($actor, 'attendance.view');
        abort_unless($scope, 403, 'ليست لديك صلاحية على الحضور.');
        if (! empty($data['branch_id'])) {
            abort_unless(Access::allowsBranch($actor, 'attendance.view', (int) $data['branch_id']), 403, 'ليست لديك صلاحية على حضور هذا الفرع.');
        }
        [$from, $to] = $this->monthRange($data['month']);
        $users = Access::limit(User::query(), $actor, 'attendance.view', 'branch_id', 'id')
            ->where('is_active', true)->whereNotNull('branch_id')
            ->with('employee.department:id,name', 'branch:id,name')
            ->whereHas('employee', fn ($q) => $q->where('tracks_attendance', true)->where('status', '!=', 'terminated')
                ->where(fn ($h) => $h->whereNull('hire_date')->orWhere('hire_date', '<=', $to))
                ->when($data['department_id'] ?? null, fn ($d, $v) => $d->where('department_id', $v)))
            ->when($data['branch_id'] ?? null, fn ($q, $v) => $q->where('branch_id', $v))
            ->when($data['q'] ?? null, fn ($q, $v) => $q->where(fn ($w) => $w->where('name', 'like', "%{$v}%")->orWhere('username', 'like', "%{$v}%")))
            ->orderBy('branch_id')->orderBy('name')->limit(1500)->get();
        $cells = $calendar->build($users, $from, $to);
        $holidays = Holiday::whereBetween('date', [$from, $to])->whereNull('branch_id')->get()->keyBy(fn ($h) => $h->date->format('Y-m-d'));
        $days = [];
        for ($d = CarbonImmutable::parse($from); $d->toDateString() <= $to; $d = $d->addDay()) {
            $days[] = ['date' => $d->toDateString(), 'dow' => $d->dayOfWeekIso, 'holiday' => $holidays->get($d->toDateString())?->name];
        }

        return response()->json([
            'month' => $data['month'],
            'days' => $days,
            'rows' => $users->map(fn (User $u) => [
                'user' => ['id' => $u->id, 'name' => $u->name, 'code' => $u->username, 'branch' => $u->branch?->name, 'department' => $u->employee?->department?->name],
                'cells' => array_map(fn ($c) => array_intersect_key($c, array_flip(['date', 'status', 'in', 'out', 'late_min', 'note'])), $cells[$u->id]),
                'totals' => AttendanceCalendar::totals($cells[$u->id]),
            ])->values(),
        ]);
    }

    /** One branch, one day: everyone who should attend and where they stand. */
    public function board(Request $request): JsonResponse
    {
        $actor = $request->user();
        $data = $request->validate(['branch_id' => ['nullable', 'integer'], 'date' => ['nullable', 'date_format:Y-m-d']]);
        $branchId = $data['branch_id'] ?? $actor->branch_id;
        abort_unless($branchId && Access::allowsBranch($actor, 'attendance.view', (int) $branchId), 403, 'ليست لديك صلاحية على حضور هذا الفرع.');
        $date = $data['date'] ?? $this->svc->now()->toDateString();
        $rows = $this->boardRows([(int) $branchId], $date)->get((int) $branchId, collect());

        return response()->json([
            'date' => $date,
            'branch_id' => (int) $branchId,
            'rows' => $rows->values(),
            'summary' => $this->boardSummary($rows),
            'can_manage' => Access::allowsBranch($actor, 'attendance.manage', (int) $branchId),
        ]);
    }

    /**
     * The command board: every person the viewer may see, today, in one list; and for a week or month,
     * each person's totals. Branches come from the viewer's attendance scope.
     */
    public function command(Request $request): JsonResponse
    {
        $actor = $request->user();
        $scope = Access::scope($actor, 'attendance.view');
        abort_unless($scope === 'all' || ($scope === 'branch' && $actor->branch_id), 403, 'ليست لديك صلاحية عرض الحضور.');
        $data = $request->validate(['date' => ['nullable', 'date_format:Y-m-d'], 'from' => ['nullable', 'date_format:Y-m-d'], 'to' => ['nullable', 'date_format:Y-m-d', 'after_or_equal:from']]);
        $date = $data['date'] ?? $this->svc->now()->toDateString();
        $closed = BranchModule::where('module', 'attendance')->where('is_enabled', false)->select('branch_id');
        $branches = Branch::where('is_active', true)->whereNotIn('id', $closed)
            ->when($scope !== 'all', fn ($q) => $q->where('id', $actor->branch_id))->orderBy('name')->get(['id', 'name']);
        $ids = $branches->modelKeys();
        $rows = $this->boardRows($ids, $date)->flatten(1)->values();

        $totals = null;
        if (! empty($data['from']) && ! empty($data['to'])) {
            abort_if(CarbonImmutable::parse($data['from'])->diffInDays(CarbonImmutable::parse($data['to'])) > 62, 422, 'أقصى مدة شهران.');
            // The same reading of each day as the monthly sheet and the employee file.
            $people = User::whereIn('id', $rows->pluck('user.id'))->with('employee')->get();
            $cells = app(AttendanceCalendar::class)->build($people, $data['from'], $data['to']);
            $pending = AttendanceDay::whereIn('user_id', $people->modelKeys())->whereBetween('date', [$data['from'], $data['to']])
                ->where('approval_status', 'pending')->whereNotNull('check_in')->selectRaw('user_id, count(*) as n')->groupBy('user_id')->pluck('n', 'user_id');
            $totals = $people->mapWithKeys(function (User $u) use ($cells, $pending) {
                $t = AttendanceCalendar::totals($cells[$u->id]);

                return [$u->id => [
                    'days' => $t['present'], 'late_days' => $t['late'], 'late_minutes' => $t['late_minutes'],
                    'worked_minutes' => $t['worked_minutes'], 'overtime_minutes' => $t['overtime_minutes'], 'pending' => (int) ($pending[$u->id] ?? 0),
                    'absent' => $t['absent'], 'leave' => $t['leave'], 'permission' => $t['permission'], 'missing' => $t['missing'],
                ]];
            });
        }

        return response()->json([
            'date' => $date,
            'now' => $this->svc->now()->format('H:i'),
            'branches' => $branches->map(fn (Branch $b) => ['id' => $b->id, 'name' => $b->name, 'can_manage' => Access::allowsBranch($actor, 'attendance.manage', $b->id)]),
            'rows' => $rows,
            'totals' => $totals,
        ]);
    }

    public function overview(Request $request): JsonResponse
    {
        abort_unless(Access::scope($request->user(), 'attendance.view') === 'all', 403, 'تتطلب هذه الصفحة صلاحية عرض حضور جميع الفروع.');
        $data = $request->validate(['date' => ['nullable', 'date_format:Y-m-d']]);
        $date = $data['date'] ?? $this->svc->now()->toDateString();
        $closed = BranchModule::where('module', 'attendance')->where('is_enabled', false)->select('branch_id');
        $branches = Branch::where('is_active', true)->whereNotIn('id', $closed)->orderBy('name')->get(['id', 'name']);
        $rows = $this->boardRows($branches->modelKeys(), $date);

        return response()->json([
            'date' => $date,
            'branches' => $branches->map(fn (Branch $branch) => [
                'id' => $branch->id,
                'name' => $branch->name,
            ] + $this->boardSummary($rows->get($branch->id, collect()))),
        ]);
    }

    public function boardRows(array $branchIds, string $date): Collection
    {
        return $this->boardRowsFor($branchIds, [$date])[$date];
    }

    /** Built boards in this request, by branches and day: the command centre asks for the same day more than once. */
    private array $boards = [];

    private ?object $boardsFor = null;

    /**
     * The board of several days at once: the same rows as boardRows() for each day, read with one query per table
     * instead of one per day.
     *
     * @return array<string, Collection> date => branch_id => rows
     */
    public function boardRowsFor(array $branchIds, array $dates): array
    {
        // The controller outlives one request (the router keeps it), so the boards belong to this request only.
        if ($this->boardsFor !== request()) {
            $this->boards = [];
            $this->boardsFor = request();
        }
        $key = implode(',', $branchIds).'|';
        $missing = array_values(array_filter(array_unique($dates), fn ($date) => ! isset($this->boards[$key.$date])));
        if ($missing) {
            $this->buildBoards($branchIds, $missing, $key);
        }

        return collect($dates)->mapWithKeys(fn ($date) => [$date => $this->boards[$key.$date]])->all();
    }

    private function buildBoards(array $branchIds, array $dates, string $key): void
    {
        $now = $this->svc->now();
        $latest = max($dates);
        $everyone = User::whereIn('branch_id', $branchIds)->where('is_active', true)->with('employee.schedule', 'employee.department', 'role')
            ->whereHas('employee', fn ($q) => $q->where('tracks_attendance', true)->where('status', '!=', 'terminated')
                ->where(fn ($employment) => $employment->whereNull('hire_date')->orWhere('hire_date', '<=', $latest)))
            ->orderBy('name')->get();
        $allDays = AttendanceDay::whereIn('date', $dates)->whereIn('user_id', $everyone->modelKeys())->get()
            ->groupBy(fn ($day) => $day->date->toDateString());
        $defaultSchedules = WorkSchedule::whereIn('branch_id', $branchIds)->orderByDesc('is_default')->orderBy('id')->get()
            ->groupBy('branch_id')->map(fn ($schedules) => $schedules->first());
        $allHolidays = Holiday::whereIn('date', $dates)
            ->where(fn ($query) => $query->whereNull('branch_id')->orWhereIn('branch_id', $branchIds))
            ->get(['date', 'branch_id'])->groupBy(fn ($holiday) => substr((string) $holiday->getRawOriginal('date'), 0, 10));
        $allSnapshots = DB::table('employee_shifts')->whereIn('branch_id', $branchIds)->whereIn('date', $dates)->get()
            ->groupBy(fn ($shift) => substr((string) $shift->date, 0, 10));
        $allLeaves = DB::table('leave_days as d')->join('leave_requests as l', 'l.id', '=', 'd.request_id')
            ->whereIn('d.date', $dates)->where('l.status', 'approved')->whereIn('l.branch_id', $branchIds)->get()
            ->groupBy(fn ($leave) => substr((string) $leave->date, 0, 10));

        foreach ($dates as $date) {
            $dayDate = CarbonImmutable::parse($date, $this->svc->tz());
            $people = $everyone->filter(fn (User $user) => ! $user->employee?->hire_date || $user->employee->hire_date->toDateString() <= $date);
            $days = ($allDays->get($date) ?? collect())->keyBy('user_id');
            $holidayBranches = ($allHolidays->get($date) ?? collect())->pluck('branch_id');
            $snapshots = ($allSnapshots->get($date) ?? collect())->keyBy('user_id');
            $leaves = ($allLeaves->get($date) ?? collect())->keyBy('user_id');
            $companyHoliday = $holidayBranches->containsStrict(null);

            $this->boards[$key.$date] = $people->groupBy('branch_id')->map(fn ($branchPeople) => $branchPeople->values()->map(function (User $user) use (
                $days, $dayDate, $now, $defaultSchedules, $holidayBranches, $companyHoliday, $snapshots, $leaves
            ) {
                $day = $days->get($user->id);
                $schedule = $user->employee?->schedule ?? $defaultSchedules->get($user->branch_id);
                $shift = $snapshots->get($user->id);
                if ($shift && $shift->branch_id == $user->branch_id) {
                    $schedule = $this->svc->fromSnapshot($shift->schedule);
                }
                $work = ! $companyHoliday && ! $holidayBranches->contains($user->branch_id)
                    && (! $schedule || in_array($dayDate->dayOfWeekIso, $schedule->work_days ?? [], true));
                $state = match (true) {
                    $day && $day->check_out !== null => 'left',
                    $day && $day->check_in !== null => $day->late_minutes > 0 ? 'late' : 'present',
                    ! $work => 'off',
                    $leaves->has($user->id) && $leaves[$user->id]->kind !== 'permission' => 'leave',
                    $this->isAbsent($dayDate, $now, $schedule) => 'absent',
                    default => 'not_yet',
                };

                return [
                    'user' => ['id' => $user->id, 'name' => $user->name, 'job_title' => $user->employee?->job_title ?? $user->role?->name, 'department' => $user->employee?->department?->name, 'branch_id' => $user->branch_id],
                    'state' => $state,
                    'permission' => ($leaves->get($user->id)?->kind === 'permission') ? substr($leaves[$user->id]->from_time, 0, 5).'–'.substr($leaves[$user->id]->to_time, 0, 5) : null,
                    'schedule_name' => $shift?->is_rest ? 'راحة أسبوعية' : $schedule?->name,
                    'schedule' => $schedule && ! $shift?->is_rest ? substr((string) $schedule->start_time, 0, 5).'–'.substr((string) $schedule->end_time, 0, 5) : null,
                    'day' => $day ? $this->day($day) : null,
                ];
            }));
        }
    }

    private function boardSummary(Collection $rows): array
    {
        return [
            'expected' => $rows->whereNotIn('state', ['off', 'leave'])->count(),
            'present' => $rows->whereIn('state', ['present', 'late', 'left'])->count(),
            'late' => $rows->filter(fn ($row) => ($row['day']['late_minutes'] ?? 0) > 0)->count(),
            'absent' => $rows->where('state', 'absent')->count(),
            'pending' => $rows->filter(fn ($row) => ($row['day']['approval_status'] ?? null) === 'pending')->count(),
        ];
    }

    /** A table of days, filtered by branch, person and dates. */
    public function days(Request $request): JsonResponse
    {
        $actor = $request->user();
        $data = $request->validate([
            'branch_id' => ['nullable', 'integer'],
            'user_id' => ['nullable', 'integer'],
            'from' => ['required', 'date_format:Y-m-d'],
            'to' => ['required', 'date_format:Y-m-d', 'after_or_equal:from'],
        ]);
        if (CarbonImmutable::parse($data['from'])->diffInDays(CarbonImmutable::parse($data['to'])) > 62) {
            throw ValidationException::withMessages(['to' => 'أقصى مدة شهران.']);
        }
        $q = Access::limit(AttendanceDay::query(), $actor, 'attendance.view', 'branch_id', 'user_id')
            ->with('user:id,name')
            ->whereBetween('date', [$data['from'], $data['to']])
            ->when($data['branch_id'] ?? null, fn ($q, $v) => $q->where('branch_id', $v))
            ->when($data['user_id'] ?? null, fn ($q, $v) => $q->where('user_id', $v))
            ->orderByDesc('date')->orderBy('user_id');
        $days = $q->limit(3000)->get();

        return response()->json(['days' => $days->map(fn ($d) => $this->day($d) + ['user' => $d->user?->only('id', 'name')]), 'totals' => $this->totals($days)]);
    }

    /** The branch manager enters or corrects a day (also for someone without a phone). Every change is kept. */
    public function setDay(Request $request): JsonResponse
    {
        $actor = $request->user();
        $data = $request->validate([
            'user_id' => ['required', 'integer', Rule::exists('users', 'id')],
            'date' => ['required', 'date_format:Y-m-d'],
            'check_in' => ['nullable', 'date_format:H:i'],
            'check_out' => ['nullable', 'date_format:H:i'],
            'reason' => ['nullable', 'string', 'max:300'],
        ]);
        $target = User::with('role', 'employee')->findOrFail($data['user_id']);

        return response()->json(['day' => $this->day($this->applyDay($actor, $target, $data))]);
    }

    /**
     * Enters or corrects one day for someone, as the branch manager or HR would by hand. Used by the
     * form above and by an approved attendance-fix request. Every change is kept.
     *
     * @param  array{date:string, check_in:?string, check_out:?string, reason:?string}  $data
     */
    public function applyDay(User $actor, User $target, array $data): AttendanceDay
    {
        $data += ['check_in' => null, 'check_out' => null, 'reason' => null];
        abort_if($actor->id === $target->id && ! $actor->isSuperAdmin(), 403, 'لا يمكنك تعديل حضورك بنفسك.');
        UserController::assertCanManage($actor, $target->role, $target->branch_id, 'attendance.manage');
        if ($data['date'] > $this->svc->now()->toDateString()) {
            throw ValidationException::withMessages(['date' => 'لا يمكن تسجيل يوم لم يأتِ بعد.']);
        }
        if (! $data['check_in'] && $data['check_out']) {
            throw ValidationException::withMessages(['check_in' => 'أدخل وقت الحضور قبل الانصراف.']);
        }
        $tz = $this->svc->tz();
        $in = $data['check_in'] ? CarbonImmutable::parse("{$data['date']} {$data['check_in']}", $tz)->utc() : null;
        $out = $data['check_out'] ? CarbonImmutable::parse("{$data['date']} {$data['check_out']}", $tz)->utc() : null;
        if ($in && $out && $out->lt($in)) {
            $shift = $this->svc->scheduleFor($target, CarbonImmutable::parse($data['date'], $tz));
            if ($shift && $shift->end_time < $shift->start_time) {
                $out = $out->setTimezone($tz)->addDay()->utc();
            }
        }
        if ($in && $out && $out->lessThanOrEqualTo($in)) {
            throw ValidationException::withMessages(['check_out' => 'يجب أن يكون الانصراف بعد الحضور.']);
        }

        $day = DB::transaction(function () use ($target, $data, $in, $out, $actor) {
            User::whereKey($target->id)->lockForUpdate()->firstOrFail();
            $day = AttendanceDay::firstOrNew(['user_id' => $target->id, 'date' => $data['date']]);
            $old = $day->exists ? ['check_in' => $this->hm($day->check_in), 'check_out' => $this->hm($day->check_out)] : null;
            $day->branch_id ??= $target->branch_id;
            $day->check_in = $in;
            $day->check_out = $out;
            $day->manually_edited = true;
            $day->approval_status = 'approved';
            $day->approved_by = $actor->id;
            $day->approved_at = now();
            $this->svc->recompute($day, $target);
            $day->save();

            foreach (['in' => $in, 'out' => $out] as $kind => $at) {
                if ($at && ! $day->punches()->where('kind', $kind)->where('at', $at)->exists()) {
                    AttendancePunch::create([
                        'user_id' => $target->id, 'branch_id' => $day->branch_id, 'attendance_day_id' => $day->id, 'kind' => $kind,
                        'at' => $at, 'method' => 'manual', 'recorded_by' => $actor->id, 'reason' => $data['reason'] ?? null,
                    ]);
                }
            }
            AttendanceEdit::create([
                'attendance_day_id' => $day->id, 'edited_by' => $actor->id, 'old_values' => $old,
                'new_values' => ['check_in' => $data['check_in'], 'check_out' => $data['check_out']], 'reason' => $data['reason'] ?? null,
            ]);
            Audit::log('attendance.edited', $target, $old, ['date' => $data['date'], 'check_in' => $data['check_in'], 'check_out' => $data['check_out']], $data['reason'] ?? null, $day->branch_id);

            return $day;
        });

        return $day->fresh();
    }

    public function approve(Request $request): JsonResponse
    {
        $actor = $request->user();
        $data = $request->validate([
            'ids' => ['required_without:date', 'array', 'max:2000'],
            'ids.*' => ['integer'],
            'branch_id' => ['required_with:date', 'nullable', 'integer'],
            'date' => ['nullable', 'date_format:Y-m-d'],
        ]);
        $q = AttendanceDay::query()->where('approval_status', 'pending');
        if (! empty($data['ids'])) {
            $q->whereIn('id', $data['ids']);
        } else {
            $q->where('branch_id', $data['branch_id'])->where('date', $data['date']);
        }
        $days = $q->get()->filter(fn ($d) => Access::allowsBranch($actor, 'attendance.manage', $d->branch_id) && $d->user_id !== $actor->id);
        AttendanceDay::whereIn('id', $days->pluck('id'))->update(['approval_status' => 'approved', 'approved_by' => $actor->id, 'approved_at' => now()]);
        if ($days->isNotEmpty()) {
            Audit::log('attendance.approved', null, null, ['count' => $days->count(), 'date' => $data['date'] ?? null], null, $days->first()->branch_id);
        }

        return response()->json(['approved' => $days->count()]);
    }

    public function history(Request $request, AttendanceDay $day): JsonResponse
    {
        abort_unless(
            $day->user_id === $request->user()->id || Access::allowsBranch($request->user(), 'attendance.view', $day->branch_id),
            403, 'ليست لديك صلاحية.'
        );
        $punches = $day->punches()->orderBy('at')->get()->map(fn ($p) => [
            'kind' => $p->kind, 'at' => $p->at->toIso8601String(), 'method' => $p->method, 'offline' => $p->recorded_offline,
            'by' => $p->recorded_by ? User::find($p->recorded_by)?->name : null, 'reason' => $p->reason,
        ]);
        $edits = AttendanceEdit::where('attendance_day_id', $day->id)->orderBy('id')->get()->map(fn ($e) => [
            'old' => $e->old_values, 'new' => $e->new_values, 'reason' => $e->reason,
            'by' => $e->edited_by ? User::find($e->edited_by)?->name : null, 'at' => $e->created_at?->toIso8601String(),
        ]);

        return response()->json(['punches' => $punches, 'edits' => $edits]);
    }

    private function isAbsent(CarbonImmutable $date, CarbonImmutable $now, $schedule): bool
    {
        return $this->svc->isAbsent($date, $now, $schedule);
    }

    private function monthRange(string $month): array
    {
        $start = CarbonImmutable::parse("{$month}-01");

        return [$start->toDateString(), $start->endOfMonth()->toDateString()];
    }

    private function totals($days): array
    {
        return [
            'days' => $days->whereNotNull('check_in')->count(),
            'worked_minutes' => (int) $days->sum('worked_minutes'),
            'late_minutes' => (int) $days->sum('late_minutes'),
            'overtime_minutes' => (int) $days->sum('overtime_minutes'),
            'late_days' => $days->where('late_minutes', '>', 0)->count(),
        ];
    }

    private function hm($t): ?string
    {
        return $t ? CarbonImmutable::instance($t)->setTimezone($this->svc->tz())->format('H:i') : null;
    }

    private function day(AttendanceDay $d): array
    {
        return [
            'id' => $d->id,
            'user_id' => $d->user_id,
            'date' => $d->date->format('Y-m-d'),
            'check_in' => $this->hm($d->check_in),
            'check_out' => $this->hm($d->check_out),
            'worked_minutes' => $d->worked_minutes,
            'late_minutes' => $d->late_minutes,
            'overtime_minutes' => $d->overtime_minutes,
            'is_work_day' => $d->is_work_day,
            'recorded_offline' => $d->recorded_offline,
            'manually_edited' => $d->manually_edited,
            'approval_status' => $d->approval_status,
        ];
    }
}
