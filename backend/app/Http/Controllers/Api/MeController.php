<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AttendancePunch;
use App\Models\PayrollItem;
use App\Services\AttendanceCalendar;
use App\Services\AttendanceService;
use App\Services\LeaveBook;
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
        $item = PayrollItem::where('user_id', $user->id)->whereHas('batch', fn ($q) => $q->whereIn('status', ['approved', 'paid']))
            ->join('payroll_batches as b', 'b.id', '=', 'payroll_items.batch_id')->orderByDesc('b.month')->orderByDesc('payroll_items.id')
            ->first(['payroll_items.*', 'b.month']);

        $emp = $user->employee?->loadMissing('department');

        return response()->json([
            'profile' => [
                'has_avatar' => (bool) $emp?->avatar_path,
                'department' => $emp?->department?->name,
                'hire_date' => $emp?->hire_date?->toDateString(),
                'status' => $emp?->status,
            ],
            'schedule' => $schedule ? [
                'name' => $schedule->name, 'start' => substr((string) $schedule->start_time, 0, 5), 'end' => substr((string) $schedule->end_time, 0, 5),
                'grace_minutes' => $schedule->grace_minutes ?? AttendancePolicy::value('grace_minutes'),
            ] : null,
            'today' => ['in' => $todayCell['in'] ?? null, 'out' => $todayCell['out'] ?? null, 'status' => $todayCell['status'] ?? null],
            'last_punch' => $punch ? ['at' => $punch->at->toIso8601String(), 'kind' => $punch->kind, 'source' => $punch->recorded_offline ? 'offline' : $punch->method] : null,
            'pending_requests' => (clone $requests)->whereIn('status', ['pending', 'escalated'])->count()
                + DB::table('employee_requests')->where('user_id', $user->id)->where('status', 'pending')->count(),
            'leave_balances' => collect(app(LeaveBook::class)->balances([$user->id], $year)[$user->id])->whereNotNull('entitled')
                ->map(fn ($b) => ['type_id' => $b['type_id'], 'name' => $b['name'], 'available' => $b['available'], 'entitled' => $b['entitled'] + $b['carried']])->values(),
            'last_payslip' => $item ? ['id' => $item->id, 'period' => $item->month, 'net' => (float) $item->net, 'acknowledged_at' => $item->acknowledged_at?->toIso8601String()] : null,
            'recent_requests' => (clone $requests)->latest('id')->limit(5)->get()->map(fn ($r) => [
                'type' => 'leave', 'kind' => $r->kind, 'title' => self::KINDS[$r->kind] ?? 'طلب', 'date' => $r->starts, 'status' => $r->status, 'at' => (string) $r->created_at,
            ])->concat(DB::table('employee_requests')->where('user_id', $user->id)->latest('id')->limit(5)->get()->map(fn ($r) => [
                'type' => 'request', 'kind' => $r->kind, 'title' => EmployeeRequestController::KINDS[$r->kind] ?? 'طلب',
                'date' => json_decode($r->payload, true)['date'] ?? substr((string) $r->created_at, 0, 10), 'status' => $r->status, 'at' => (string) $r->created_at,
            ]))->sortByDesc('at')->take(5)->map(fn ($r) => array_diff_key($r, ['at' => 1]))->values(),
            'month' => array_map(fn ($c) => ['date' => $c['date'], 'status' => $c['status']], $month),
            'unread_notifications' => DB::table('notifications')->where('user_id', $user->id)->whereNull('read_at')->count(),
        ]);
    }

    /** The employee's own files (ID, contract…), each downloadable through the employee file route. */
    public function documents(Request $request): JsonResponse
    {
        $user = $request->user()->loadMissing('employee');
        $files = $user->employee ? $user->employee->attachments()->latest('id')->get() : collect();

        return response()->json(['documents' => $files->map(fn ($a) => [
            'id' => $a->id, 'type' => $a->type, 'name' => $a->original_name, 'mime' => $a->mime, 'size' => $a->size,
            'created_at' => $a->created_at?->toIso8601String(), 'url' => "/api/employees/{$user->id}/attachments/{$a->id}",
        ])]);
    }

    /** The two contact details an employee may change themself. */
    public function contact(Request $request): JsonResponse
    {
        $user = $request->user()->loadMissing('employee');
        abort_unless($user->employee, 422, 'لا يوجد ملف موظف لحسابك.');
        $data = $request->validate([
            'email' => ['sometimes', 'nullable', 'email:rfc', 'max:120'],
            'phone' => ['sometimes', 'nullable', 'string', 'regex:/^05[0-9]{8}$/'],
        ], ['phone.regex' => 'رقم الجوال غير صحيح.']);
        $old = $user->employee->only(array_keys($data));
        $user->employee->update($data);
        \App\Support\Audit::log('employee.contact', $user, $old, $data);

        return response()->json(['email' => $user->employee->email, 'phone' => $user->employee->phone]);
    }
}
