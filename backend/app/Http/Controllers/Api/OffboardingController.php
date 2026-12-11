<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Advance;
use App\Models\Employee;
use App\Models\EmployeeStatusLog;
use App\Models\User;
use App\Services\AttendanceService;
use App\Support\Audit;
use App\Support\Notify;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Ending someone's service: a preview of what is still open (unpaid days, leave left, advances, seals
 * in hand) and the step itself. It shows figures only; it never works out a final settlement.
 */
class OffboardingController extends Controller
{
    public function show(Request $request, User $user, AttendanceService $svc): JsonResponse
    {
        $this->authorize_($request->user(), $user);

        return response()->json($this->preview($user, $svc, $request->query('last_day')));
    }

    public function store(Request $request, User $user, AttendanceService $svc): JsonResponse
    {
        $actor = $request->user();
        $this->authorize_($actor, $user);
        $data = $request->validate([
            'last_day' => ['required', 'date_format:Y-m-d'],
            'reason' => ['required', Rule::in(array_keys(Employee::EXIT_REASONS))],
            'note' => ['nullable', 'string', 'max:400'],
        ]);
        $emp = $user->employee ?? Employee::firstOrCreate(['user_id' => $user->id]);
        abort_if($emp->status === 'terminated', 422, 'انتهت خدمة هذا الموظف من قبل.');
        abort_if($emp->hire_date && $data['last_day'] < $emp->hire_date->format('Y-m-d'), 422, 'آخر يوم قبل تاريخ التعيين.');
        $reason = Employee::EXIT_REASONS[$data['reason']].(! empty($data['note']) ? ': '.$data['note'] : '');
        DB::transaction(function () use ($emp, $user, $actor, $data, $reason) {
            EmployeeStatusLog::create(['employee_id' => $emp->id, 'from_status' => $emp->status, 'to_status' => 'terminated',
                'reason' => $reason, 'changed_by' => $actor->id, 'changed_at' => now()]);
            $old = $emp->status;
            $emp->forceFill(['status' => 'terminated', 'termination_reason' => mb_substr($reason, 0, 500), 'last_day' => $data['last_day'], 'exit_reason' => $data['reason']])->save();
            $user->forceFill(['is_active' => false])->save();
            $user->tokens()->delete();
            Audit::log('employee.offboarded', $user, ['status' => $old], ['status' => 'terminated', 'last_day' => $data['last_day'], 'reason' => $data['reason']], $data['note'] ?? null);
            Notify::event('employee.status', ['title' => 'انتهت خدمة '.$user->name, 'body' => $reason, 'link' => '/employees/'.$user->id], $user->branch_id, 'important');
        });

        return response()->json(['ok' => true] + $this->preview($user->fresh(), $svc, $data['last_day']));
    }

    private function preview(User $user, AttendanceService $svc, ?string $lastDay): array
    {
        $user->loadMissing('employee', 'branch:id,name');
        $emp = $user->employee;
        $end = $lastDay && preg_match('/^\d{4}-\d{2}-\d{2}$/', $lastDay) ? $lastDay : ($emp?->last_day?->format('Y-m-d') ?? $svc->now()->toDateString());
        // Pay is settled by month: the first day not covered by a final approved or paid batch.
        $settled = DB::table('payroll_items as i')->join('payroll_batches as b', 'b.id', '=', 'i.batch_id')->where('i.user_id', $user->id)
            ->where('b.is_final', true)->whereIn('b.status', ['approved', 'paid'])->max('b.month');
        $from = $settled ? CarbonImmutable::parse($settled.'-01')->addMonth()->toDateString() : ($emp?->hire_date?->format('Y-m-d') ?? $end);
        $from = min($from, $end);
        $year = (int) substr($end, 0, 4);
        $annualDays = LeaveController::annualDays($user->id, $year);
        $advances = Advance::where('user_id', $user->id)->get()->map(fn ($a) => ['id' => $a->id, 'amount' => (float) $a->amount, 'remaining' => $a->remaining()])
            ->filter(fn ($a) => $a['remaining'] > 0)->values();

        return [
            'employee' => ['id' => $user->id, 'name' => $user->name, 'branch' => $user->branch?->name, 'status' => $emp?->status,
                'hire_date' => $emp?->hire_date?->format('Y-m-d'), 'last_day' => $emp?->last_day?->format('Y-m-d'), 'exit_reason' => $emp?->exit_reason],
            'unpaid' => ['from' => $from, 'to' => $end, 'calendar_days' => (int) CarbonImmutable::parse($from)->diffInDays(CarbonImmutable::parse($end)) + 1,
                'attended_days' => DB::table('attendance_days')->where('user_id', $user->id)->whereBetween('date', [$from, $end])->whereNotNull('check_in')->count()],
            'leave' => ['year' => $year, 'entitled' => $annualDays, 'used' => LeaveController::annualUsed($user->id, $year),
                'remaining' => $annualDays === null ? null : max(0, $annualDays - LeaveController::annualUsed($user->id, $year))],
            'advances' => $advances, 'advances_remaining' => round($advances->sum('remaining'), 2),
            'custody' => ['seals_in_hand' => $this->sealsInHand($user)],
            'reasons' => Employee::EXIT_REASONS,
        ];
    }

    private function sealsInHand(User $user): int
    {
        $ledger = json_decode((string) DB::table('branch_seal_ledgers')->where('branch_id', $user->branch_id)->value('records'), true);

        return collect($ledger['seals'] ?? [])->filter(fn ($s) => (string) ($s['technicianId'] ?? '') === (string) $user->id
            && ! in_array($s['status'] ?? '', ['used', 'damaged', 'lost', 'in_stock'], true))->count();
    }

    private function authorize_(User $actor, User $user): void
    {
        abort_if($actor->id === $user->id, 403, 'لا يمكنك إنهاء خدمتك بنفسك.');
        UserController::assertCanManage($actor, $user->role, $user->branch_id, 'employees.manage');
    }
}
