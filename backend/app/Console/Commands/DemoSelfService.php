<?php

namespace App\Console\Commands;

use App\Http\Controllers\Api\ApprovalController;
use App\Http\Controllers\Api\EmployeeRequestController;
use App\Http\Controllers\Api\LeaveController;
use App\Http\Controllers\Api\PayrollController;
use App\Models\PayrollItem;
use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Console\Command;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpKernel\Exception\HttpException;

/**
 * Leave balances by type, self-service requests in every state, payslips acknowledged or objected to,
 * and the notices all of that raises: made through the same functions the pages call.
 */
class DemoSelfService extends Command
{
    protected $signature = 'app:demo-self-service';

    protected $description = 'بيانات تجريبية لأرصدة الإجازات والطلبات الذاتية وإقرار الكشوف والإشعارات';

    public function handle(): int
    {
        $hr = User::where('username', 'hr.demo')->first();
        if (! $hr || DB::table('employee_requests')->exists()) {
            $this->line('تخطّي: لا توجد بيانات العرض، أو أُضيفت الطلبات من قبل.');

            return self::SUCCESS;
        }
        $today = CarbonImmutable::now(config('app.business_timezone'))->startOfDay();
        $year = $today->year;
        $types = DB::table('leave_types')->pluck('id', 'code');

        // Balances: annual and emergency for everyone who records attendance; a few carry days over.
        $people = User::whereNotNull('branch_id')->whereHas('employee', fn ($q) => $q->where('tracks_attendance', true))->orderBy('id')->get();
        $rows = [];
        foreach ($people as $k => $p) {
            $rows[] = ['user_id' => $p->id, 'leave_type_id' => $types['annual'], 'year' => $year, 'entitled' => 14, 'carried' => $k % 4 === 0 ? 3 : 0, 'created_at' => now(), 'updated_at' => now()];
            $rows[] = ['user_id' => $p->id, 'leave_type_id' => $types['emergency'], 'year' => $year, 'entitled' => 3, 'carried' => 0, 'created_at' => now(), 'updated_at' => now()];
        }
        DB::table('leave_balances')->insertOrIgnore($rows);

        $u = fn (string $name) => User::where('username', $name)->first();
        $camp = ['manager' => $u('camp2.manager'), 'c1' => $u('camp2.c1'), 'c2' => $u('camp2.c2'), 't1' => $u('camp2.t1'), 't2' => $u('camp2.t2')];
        $gaza = ['manager' => $u('gaza.manager'), 'c1' => $u('gaza.c1'), 't1' => $u('gaza.t1')];
        $day = fn (int $back) => $today->subDays($back)->toDateString();

        // Leaves by type: an emergency leave approved, an annual one waiting, an unpaid one refused.
        $leave = fn (?User $who, array $body) => $who ? $this->try(fn () => $this->as($who, fn (Request $r) => app(LeaveController::class)->store($r), $body)->getData(true)['id'] ?? null) : null;
        $decide = fn (User $by, ?int $id, string $action, ?string $note = null) => $id ? $this->try(fn () => app(LeaveController::class)->decideAs($this->login($by), $id, $action, $note)) : null;
        $decide($hr, $leave($camp['t2'], ['leave_type_id' => $types['emergency'], 'starts' => $day(9), 'ends' => $day(9), 'reason' => 'ظرف عائلي طارئ.']), 'approved');
        $leave($gaza['c1'], ['leave_type_id' => $types['annual'], 'starts' => $today->addDays(10)->toDateString(), 'ends' => $today->addDays(12)->toDateString(), 'reason' => 'سفر عائلي.']);
        $decide($hr, $leave($gaza['t1'], ['leave_type_id' => $types['unpaid'], 'starts' => $today->addDays(5)->toDateString(), 'ends' => $today->addDays(6)->toDateString(), 'reason' => 'شأن خاص.']), 'rejected', 'ضغط العمل في الأسبوع القادم.');

        // Self-service requests in every state.
        $request = fn (?User $who, string $kind, array $payload) => $who ? $this->try(fn () => $this->as($who, fn (Request $r) => app(EmployeeRequestController::class)->store($r, app(\App\Services\AttendanceService::class)),
            ['kind' => $kind, 'payload' => $payload])->getData(true)['request']['id'] ?? null) : null;
        $approve = fn (User $by, ?int $id, string $decision, ?string $note = null) => $id ? $this->try(fn () => app(EmployeeRequestController::class)->decideAs($this->login($by), $id, $decision, $note)) : null;
        $approve($camp['manager'], $request($camp['c1'], 'attendance_fix', ['date' => $day(3), 'check_out' => '15:30', 'reason' => 'نفدت بطارية الجوال قبل تسجيل الانصراف.']), 'approve', 'تم التأكد من دفتر الحضور.');
        $request($camp['c2'], 'attendance_fix', ['date' => $day(2), 'check_in' => '07:40', 'reason' => 'لم تعمل الورقة عند المسح.']);
        $request($camp['t1'], 'overtime', ['date' => $day(1), 'minutes' => 90, 'reason' => 'إصلاح عطل في خط المنطقة الشرقية بعد الدوام.']);
        $approve($gaza['manager'], $request($gaza['t1'], 'overtime', ['date' => $day(4), 'minutes' => 120, 'reason' => 'تبديل كابل رئيسي.']), 'reject', 'العمل كان ضمن المهمة المخطط لها.');
        $approve($hr, $request($camp['c1'], 'salary_certificate', ['addressee' => 'بنك فلسطين', 'purpose' => 'فتح حساب']), 'approve');
        $request($gaza['c1'], 'employment_letter', ['addressee' => 'إلى من يهمه الأمر', 'purpose' => 'تقديم أوراق رسمية']);
        if ($id = $request($camp['t2'], 'employment_letter', [])) {
            $this->try(fn () => $this->as($camp['t2'], fn (Request $r) => app(EmployeeRequestController::class)->cancel($r, $id), []));
        }

        // Payslips: most acknowledged, one objection answered and one still open.
        $items = PayrollItem::whereHas('batch', fn ($q) => $q->whereIn('status', ['approved', 'paid']))->with('user')->orderBy('id')->get();
        foreach ($items as $k => $item) {
            if ($k % 5 === 4) {
                continue;
            }
            $this->try(fn () => $this->as($item->user, fn (Request $r) => app(PayrollController::class)->acknowledge($r, $item), []));
        }
        $objections = $items->whereIn('user_id', collect([$camp['c2'], $gaza['t1']])->filter()->pluck('id'))->values();
        foreach ($objections as $k => $item) {
            $this->try(fn () => $this->as($item->user, fn (Request $r) => app(PayrollController::class)->objection($r, $item),
                ['note' => $k === 0 ? 'لم تُحسب ساعات العمل الإضافي في آخر أسبوع.' : 'خُصم قسط السلفة مرتين.']));
        }
        if ($first = $objections->first()) {
            $this->try(fn () => app(PayrollController::class)->resolveAs($this->login($hr), $first->fresh(), 'راجعنا الحضور: الساعات الإضافية ستُصرف في الدفعة الثانية.'));
        }

        // The quarter-hour scan: late reports today, overdue tasks.
        Auth::forgetUser();
        app()->instance('request', Request::create('/'));
        $this->callSilent('app:notify-scan');
        // Some notices already read, so the list has both.
        DB::table('notifications')->whereRaw('id % 3 = 0')->update(['read_at' => now()]);

        $this->line('✓ أرصدة الإجازات، والطلبات الذاتية، وإقرار الكشوف، و'.DB::table('notifications')->count().' إشعاراً');

        return self::SUCCESS;
    }

    private function login(User $as): User
    {
        $request = Request::create('/', 'POST');
        $request->setUserResolver(fn () => $as);
        app()->instance('request', $request);
        Auth::setUser($as);

        return $as;
    }

    private function as(User $as, callable $action, array $body)
    {
        $request = Request::create('/', 'POST', $body);
        $request->setUserResolver(fn () => $as);
        app()->instance('request', $request);
        Auth::setUser($as);

        return $action($request);
    }

    /** A demo step that the rules refuse (a holiday, a full balance) is skipped, not fatal. */
    private function try(callable $step)
    {
        try {
            return $step();
        } catch (HttpException|\Illuminate\Validation\ValidationException $e) {
            $this->warn('تخطّي خطوة: '.($e instanceof HttpException ? $e->getMessage() : collect($e->errors())->flatten()->first()));

            return null;
        }
    }
}
