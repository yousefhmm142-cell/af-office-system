<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Role;
use App\Models\User;
use App\Services\AttendanceService;
use App\Services\LeaveBook;
use App\Support\Access;
use App\Support\Audit;
use App\Support\Notify;
use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class LeaveController extends Controller
{
    public function __construct(private AttendanceService $attendance) {}

    public static function annualUsed(int $userId, int $year): int
    {
        $annual = DB::table('leave_types')->where('code', 'annual')->value('id');

        return $annual ? app(LeaveBook::class)->used($userId, $annual, $year) : 0;
    }

    /** The annual entitlement (entitled + carried) for a year, or null when none was set. */
    public static function annualDays(int $userId, int $year): ?int
    {
        $annual = DB::table('leave_types')->where('code', 'annual')->value('id');

        return $annual ? app(LeaveBook::class)->entitlement($userId, $annual, $year) : null;
    }

    public function allowance(Request $request, User $user): JsonResponse
    {
        $actor = $request->user();
        abort_unless($user->id !== $actor->id && Access::allowsBranch($actor, 'leaves.decide', $user->branch_id), 403);
        $data = $request->validate(['year' => ['required', 'integer', 'between:2000,2100'], 'days' => ['required', 'integer', 'between:0,366']]);
        DB::transaction(function () use ($user, $data) {
            User::whereKey($user->id)->lockForUpdate()->firstOrFail();
            abort_if($data['days'] < self::annualUsed($user->id, $data['year']), 422, 'الرصيد أقل من الأيام المعتمدة.');
            DB::table('leave_balances')->updateOrInsert(
                ['user_id' => $user->id, 'leave_type_id' => DB::table('leave_types')->where('code', 'annual')->value('id'), 'year' => $data['year']],
                ['entitled' => $data['days'], 'updated_at' => now(), 'created_at' => now()]);
            Audit::log('leave.allowance', $user, null, $data);
        });

        return response()->json(['ok' => true]);
    }

    public function index(Request $request): JsonResponse
    {
        $actor = $request->user();
        $query = $this->visibleRequests($actor)
            ->selectSub(DB::table('leave_request_reads')->selectRaw('count(*)')->whereColumn('leave_request_id', 'l.id')->where('user_id', $actor->id), 'read');

        return response()->json(['requests' => $query->orderByDesc('l.id')->get()]);
    }

    public function read(Request $request, int $id): JsonResponse
    {
        $actor = $request->user();
        abort_unless($this->visibleRequests($actor)->where('l.id', $id)->exists(), 404);
        DB::table('leave_request_reads')->insertOrIgnore(['leave_request_id' => $id, 'user_id' => $actor->id]);

        return response()->json(['ok' => true]);
    }

    private function visibleRequests(User $actor): Builder
    {
        $query = DB::table('leave_requests as l')->join('users as u', 'l.user_id', '=', 'u.id')->select('l.*', 'u.name')
            ->selectSub(DB::table('leave_days')->selectRaw('count(*)')->whereColumn('request_id', 'l.id'), 'days');
        $final = Access::scope($actor, 'leaves.final');
        $decide = Access::scope($actor, 'leaves.decide');
        $query->where(function ($q) use ($actor, $final, $decide) {
            $q->where('l.user_id', $actor->id);
            if ($final === 'all') {
                $q->orWhere('l.status', 'escalated');
            } elseif ($final === 'branch') {
                $q->orWhere(fn ($w) => $w->where('l.status', 'escalated')->where('l.branch_id', $actor->branch_id));
            }
            if ($decide === 'all') {
                $q->orWhereNotNull('l.branch_id');
            } elseif ($decide === 'branch') {
                $q->orWhere('l.branch_id', $actor->branch_id);
            }
        });

        return $query;
    }

    public function store(Request $request): JsonResponse
    {
        $actor = $request->user();
        abort_unless($actor->branch_id, 422, 'يلزم تحديد الفرع في ملف الموظف.');
        $data = $request->validate([
            'kind' => ['required_without:leave_type_id', Rule::in(['annual', 'sick', 'other', 'permission'])],
            'leave_type_id' => ['nullable', 'integer', Rule::exists('leave_types', 'id')->where('active', true)],
            'starts' => ['required', 'date_format:Y-m-d'],
            'ends' => ['required', 'date_format:Y-m-d', 'after_or_equal:starts'],
            'from_time' => ['required_if:kind,permission', 'prohibited_unless:kind,permission', 'date_format:H:i'],
            'to_time' => ['required_if:kind,permission', 'prohibited_unless:kind,permission', 'date_format:H:i'],
            'reason' => ['required', 'string', 'max:300'],
        ]);
        if (! empty($data['leave_type_id'])) {
            abort_if(($data['kind'] ?? null) === 'permission', 422, 'الإذن لا يحمل نوع إجازة.');
            $data['kind'] = LeaveBook::kindOf(DB::table('leave_types')->find($data['leave_type_id']));
        } else {
            $data['leave_type_id'] = app(LeaveBook::class)->typeFor($data['kind'], null)?->id;
        }
        $id = DB::transaction(function () use ($actor, $data) {
            User::whereKey($actor->id)->lockForUpdate()->firstOrFail();
            $days = $this->scheduledDays($actor, $data);
            abort_if(DB::table('leave_requests')->where('user_id', $actor->id)->whereIn('status', ['pending', 'escalated', 'approved'])
                ->where('starts', '<=', $data['ends'])->where('ends', '>=', $data['starts'])->exists(), 422, 'يوجد طلب قائم في هذه الفترة.');
            $id = DB::table('leave_requests')->insertGetId($data + ['user_id' => $actor->id, 'branch_id' => $actor->branch_id, 'created_at' => now(), 'updated_at' => now()]);
            $this->saveDays($id, $days);
            Audit::log('leave.requested', $actor, null, ['request_id' => $id]);
            Notify::event('leave.requested', ['title' => ($data['kind'] === 'permission' ? 'طلب إذن من ' : 'طلب إجازة من ').$actor->name,
                'body' => $data['starts'].($data['ends'] !== $data['starts'] ? ' → '.$data['ends'] : ''), 'link' => '/requests?open=leave-'.$id, 'to' => Notify::hrDesk()], $actor->branch_id);

            return $id;
        });

        return response()->json(['id' => $id], 201);
    }

    private function scheduledDays(User $user, array $data): array
    {
        $start = CarbonImmutable::parse($data['starts'], $this->attendance->tz());
        $end = CarbonImmutable::parse($data['ends'], $this->attendance->tz());
        abort_if($start->diffInDays($end) > 365, 422, 'أقصى فترة للطلب سنة.');
        $permission = $data['kind'] === 'permission';
        abort_if($permission && ! $start->equalTo($end), 422, 'الإذن يكون في يوم واحد.');
        $days = [];
        for ($day = $start; $day->lte($end); $day = $day->addDay()) {
            $schedule = $this->attendance->scheduleFor($user, $day);
            abort_unless($schedule, 422, 'يجب تحديد دوام الموظف أولاً.');
            if (! $this->attendance->isWorkDay($schedule, $day, $user->branch_id)) {
                continue;
            }
            if ($permission) {
                $shiftStart = $day->setTimeFromTimeString($schedule->start_time);
                $shiftEnd = $day->setTimeFromTimeString($schedule->end_time);
                $from = $day->setTimeFromTimeString($data['from_time']);
                $to = $day->setTimeFromTimeString($data['to_time']);
                if ($shiftEnd->lt($shiftStart)) {
                    $shiftEnd = $shiftEnd->addDay();
                    if ($from->lt($shiftStart)) {
                        $from = $from->addDay();
                    }
                    if ($to->lt($shiftStart)) {
                        $to = $to->addDay();
                    }
                }
                abort_if($from->lt($shiftStart) || $to->gt($shiftEnd) || $to->lte($from), 422, 'يجب أن تكون ساعات الإذن ضمن الدوام.');
            }
            $days[] = $day->toDateString();
        }
        abort_unless($days, 422, 'الفترة المحددة تقع ضمن أيام الراحة.');

        return $days;
    }

    private function saveDays(int $id, array $days): void
    {
        DB::table('leave_days')->where('request_id', $id)->delete();
        DB::table('leave_days')->insert(array_map(fn ($day) => ['request_id' => $id, 'date' => $day], $days));
    }

    public function decide(Request $request, int $id): JsonResponse
    {
        $action = $request->validate(['action' => ['required', Rule::in(['approved', 'rejected', 'cancelled', 'escalated'])]])['action'];
        $note = $request->validate(['note' => ['nullable', 'string', 'max:500']])['note'] ?? null;
        $this->decideAs($request->user(), $id, $action, $note);

        return response()->json(['ok' => true]);
    }

    /** The requester withdraws a request that nobody decided yet. */
    public function cancel(Request $request, int $id): JsonResponse
    {
        $row = DB::table('leave_requests')->find($id);
        abort_unless($row && $row->user_id === $request->user()->id, 404);
        abort_unless(in_array($row->status, ['pending', 'escalated'], true), 422, 'لا يمكن إلغاء طلب بعد القرار عليه.');
        $this->decideAs($request->user(), $id, 'cancelled', null);

        return response()->json(['ok' => true, 'status' => 'cancelled']);
    }

    /** Which actions this person may take on a request, by the existing rules (none on their own but cancelling). */
    public static function actionsFor(User $actor, object $row): array
    {
        if ($row->user_id == $actor->id) {
            return in_array($row->status, ['pending', 'escalated'], true) ? ['cancelled'] : [];
        }
        $actions = [];
        if (Access::allowsBranch($actor, 'leaves.decide', $row->branch_id)) {
            $actions = $row->status === 'pending' ? ['approved', 'rejected', 'escalated', 'cancelled'] : ($row->status === 'approved' ? ['cancelled'] : []);
        }
        if ($row->status === 'escalated' && Access::allowsBranch($actor, 'leaves.final', $row->branch_id)) {
            $actions = array_merge($actions, ['approved', 'rejected']);
        }

        return array_values(array_unique($actions));
    }

    public function decideAs(User $actor, int $id, string $action, ?string $note): void
    {
        DB::transaction(function () use ($id, $actor, $action, $note) {
            $row = DB::table('leave_requests')->where('id', $id)->lockForUpdate()->first();
            abort_unless($row, 404);
            $own = $row->user_id == $actor->id;
            $hr = $row->user_id !== $actor->id && Access::allowsBranch($actor, 'leaves.decide', $row->branch_id);
            $management = $row->status === 'escalated' && Access::allowsBranch($actor, 'leaves.final', $row->branch_id);
            $allowed = $own ? $action === 'cancelled' && in_array($row->status, ['pending', 'escalated']) :
                (($hr && (($row->status === 'pending') || ($row->status === 'approved' && $action === 'cancelled'))) ||
                ($management && in_array($action, ['approved', 'rejected'])));
            abort_unless($allowed, 403, 'هذا الإجراء غير متاح.');
            $target = User::whereKey($row->user_id)->lockForUpdate()->firstOrFail();
            if ($action === 'approved') {
                abort_unless($target->branch_id == $row->branch_id, 422, 'تغيّر فرع الموظف منذ تقديم الطلب.');
                $dates = $this->scheduledDays($target, (array) $row);
                $type = $row->kind === 'permission' ? null : app(LeaveBook::class)->typeFor($row->kind, $row->leave_type_id);
                if ($type?->deducts_balance) {
                    $book = app(LeaveBook::class);
                    foreach (collect($dates)->countBy(fn ($date) => substr($date, 0, 4)) as $year => $count) {
                        $allowance = $book->entitlement($target->id, $type->id, (int) $year);
                        abort_if($allowance === null, 422, 'حدّد رصيد إجازة «'.$type->name.'» للموظف لسنة '.$year.' قبل الاعتماد.');
                        abort_if($book->used($target->id, $type->id, (int) $year) + $count > $allowance, 422, 'رصيد إجازة «'.$type->name.'» غير كافٍ.');
                    }
                }
                $this->saveDays($id, $dates);
            }
            DB::table('leave_requests')->where('id', $id)->update(['status' => $action, 'updated_at' => now()]);
            DB::table('leave_request_reads')->where('leave_request_id', $id)->where('user_id', '!=', $actor->id)->delete();
            $labels = ['approved' => 'اعتُمد', 'rejected' => 'رُفض', 'escalated' => 'أُحيل إلى الإدارة', 'cancelled' => 'أُلغي'];
            if ($row->user_id !== $actor->id) {
                Notify::event('leave.decided', ['title' => ($row->kind === 'permission' ? 'طلب الإذن ' : 'طلب الإجازة ').$labels[$action],
                    'body' => $note, 'link' => '/requests', 'to' => [$row->user_id]], null, $action === 'escalated' ? 'important' : 'normal');
            }
            Audit::log('leave.decision', $target, ['status' => $row->status], ['request_id' => $id, 'status' => $action], $management && in_array($action, ['approved', 'rejected'], true) ? $note : null);
        });
    }
}
