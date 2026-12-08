<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AttendancePunch;
use App\Models\PayrollItem;
use App\Services\AttendanceCalendar;
use App\Services\AttendanceService;
use App\Support\AttendancePolicy;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** The employee's own home page: today, the last scan, requests, leave balance, the last payslip and the month at a glance. */
class MeController extends Controller
{
    private const KINDS = ['annual' => 'إجازة سنوية', 'sick' => 'إجازة مرضية', 'other' => 'إجازة أخرى', 'permission' => 'إذن'];

    public function home(Request $request, AttendanceService $svc, AttendanceCalendar $calendar): JsonResponse
    {
        $user = $request->user()->loadMissing('employee');
        $now = $svc->now();
        $today = $now->toDateString();
        $schedule = $user->branch_id ? $svc->scheduleFor($user, $now) : null;
        $month = $user->employee && $user->branch_id
            ? $calendar->build(collect([$user]), $now->startOfMonth()->toDateString(), $now->endOfMonth()->toDateString())[$user->id] : [];
        $todayCell = collect($month)->firstWhere('date', $today);
        $punch = AttendancePunch::where('user_id', $user->id)->latest('at')->first();

        $requests = DB::table('leave_requests')->where('user_id', $user->id);
        $year = $now->year;
        $entitled = DB::table('annual_leave_allowances')->where('user_id', $user->id)->where('year', $year)->value('days');
        $item = PayrollItem::where('user_id', $user->id)->whereHas('batch', fn ($q) => $q->whereIn('status', ['approved', 'paid']))
            ->join('payroll_batches as b', 'b.id', '=', 'payroll_items.batch_id')->orderByDesc('b.month')->orderByDesc('payroll_items.id')
            ->first(['payroll_items.*', 'b.month']);

        return response()->json([
            'schedule' => $schedule ? [
                'name' => $schedule->name, 'start' => substr((string) $schedule->start_time, 0, 5), 'end' => substr((string) $schedule->end_time, 0, 5),
                'grace_minutes' => $schedule->grace_minutes ?? AttendancePolicy::value('grace_minutes'),
            ] : null,
            'today' => ['in' => $todayCell['in'] ?? null, 'out' => $todayCell['out'] ?? null, 'status' => $todayCell['status'] ?? null],
            'last_punch' => $punch ? ['at' => $punch->at->toIso8601String(), 'kind' => $punch->kind, 'source' => $punch->recorded_offline ? 'offline' : $punch->method] : null,
            'pending_requests' => (clone $requests)->whereIn('status', ['pending', 'escalated'])->count(),
            'leave_balances' => $entitled === null ? [] : [[
                'type_id' => null, 'key' => 'annual', 'name' => 'إجازة سنوية', 'entitled' => (int) $entitled,
                'available' => max(0, (int) $entitled - LeaveController::annualUsed($user->id, $year)),
            ]],
            'last_payslip' => $item ? ['id' => $item->id, 'period' => $item->month, 'net' => (float) $item->net, 'acknowledged_at' => null] : null,
            'recent_requests' => (clone $requests)->latest('id')->limit(5)->get()->map(fn ($r) => [
                'type' => 'leave', 'kind' => $r->kind, 'title' => self::KINDS[$r->kind] ?? 'طلب', 'date' => $r->starts, 'status' => $r->status,
            ]),
            'month' => array_map(fn ($c) => ['date' => $c['date'], 'status' => $c['status']], $month),
        ]);
    }
}
