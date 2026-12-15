<?php

namespace Tests\Feature;

use App\Models\AttendanceDay;
use App\Models\Branch;
use App\Models\EmployeeAttachment;
use App\Models\Role;
use App\Models\User;
use App\Models\WorkSchedule;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class SelfServiceTest extends TestCase
{
    private Branch $branch;

    protected function setUp(): void
    {
        parent::setUp();
        $this->branch = $this->makeBranch('مخيم 2');
        WorkSchedule::create(['branch_id' => $this->branch->id, 'name' => 'عادي', 'start_time' => '08:00', 'end_time' => '16:00', 'work_days' => WorkSchedule::ALL_DAYS, 'is_default' => true]);
        $this->travelTo(CarbonImmutable::parse('2026-11-20 10:00', 'Asia/Gaza'));
    }

    private function type(string $code): int
    {
        return DB::table('leave_types')->where('code', $code)->value('id');
    }

    public function test_leave_types_are_seeded_and_managed_by_hr_only(): void
    {
        $this->actAs(Role::EMPLOYEE, $this->branch);
        $this->getJson('/api/leave-types')->assertOk()->assertJsonCount(4, 'types')->assertJsonPath('types.0.code', 'annual')
            ->assertJsonPath('can_manage', false);
        $this->postJson('/api/leave-types', ['name' => 'أمومة', 'annual_days' => 70, 'paid' => true, 'deducts_balance' => true])->assertForbidden();
        $this->actAs(Role::BRANCH_MANAGER, $this->branch);
        $this->postJson('/api/leave-types', ['name' => 'أمومة', 'annual_days' => 70, 'paid' => true, 'deducts_balance' => true])->assertForbidden();

        $this->actAs(Role::HR);
        $id = $this->postJson('/api/leave-types', ['name' => 'أمومة', 'annual_days' => 70, 'paid' => true, 'deducts_balance' => true])
            ->assertCreated()->assertJsonPath('type.name', 'أمومة')->json('type.id');
        $this->patchJson("/api/leave-types/$id", ['active' => false])->assertOk()->assertJsonPath('type.active', false);
        $this->getJson('/api/leave-types')->assertJsonCount(5, 'types');
        $this->actAs(Role::EMPLOYEE, $this->branch);
        $this->getJson('/api/leave-types')->assertJsonCount(4, 'types');
    }

    public function test_balances_by_type_and_the_emergency_type_draws_on_its_own_balance(): void
    {
        $employee = $this->actAs(Role::EMPLOYEE, $this->branch);
        $id = $this->postJson('/api/leaves', ['leave_type_id' => $this->type('emergency'), 'starts' => '2026-11-22', 'ends' => '2026-11-23', 'reason' => 'ظرف عائلي'])
            ->assertCreated()->json('id');
        $this->assertSame('other', DB::table('leave_requests')->where('id', $id)->value('kind'));
        $this->putJson("/api/employees/{$employee->id}/leave-balances", ['year' => 2026, 'balances' => [['type_id' => $this->type('emergency'), 'entitled' => 5]]])->assertForbidden();

        $this->actAs(Role::HR);
        $this->patchJson("/api/leaves/$id", ['action' => 'approved'])->assertStatus(422);
        $this->putJson("/api/employees/{$employee->id}/leave-balances", ['year' => 2026, 'balances' => [
            ['type_id' => $this->type('emergency'), 'entitled' => 1], ['type_id' => $this->type('annual'), 'entitled' => 14, 'carried' => 2],
        ]])->assertOk();
        $this->patchJson("/api/leaves/$id", ['action' => 'approved'])->assertStatus(422);
        $this->putJson("/api/employees/{$employee->id}/leave-balances", ['year' => 2026, 'balances' => [['type_id' => $this->type('emergency'), 'entitled' => 3]]])->assertOk();
        $this->patchJson("/api/leaves/$id", ['action' => 'approved'])->assertOk();
        $this->putJson("/api/employees/{$employee->id}/leave-balances", ['year' => 2026, 'balances' => [['type_id' => $this->type('emergency'), 'entitled' => 1]]])->assertStatus(422);

        $balances = collect($this->getJson("/api/leave-balances?user_id={$employee->id}&year=2026")->assertOk()->json('balances'))->keyBy('code');
        $this->assertSame(['entitled' => 3, 'used' => 2, 'available' => 1], array_intersect_key($balances['emergency'], array_flip(['entitled', 'used', 'available'])));
        $this->assertSame(16, $balances['annual']['available']);
        $this->assertNull($balances['sick']['entitled']);

        Sanctum::actingAs($employee);
        $this->getJson('/api/leave-balances')->assertOk()->assertJsonPath('can_edit', false);
        $this->getJson('/api/me/home')->assertOk()->assertJsonCount(2, 'leave_balances');
        $this->actAs(Role::EMPLOYEE, $this->branch);
        $this->getJson("/api/leave-balances?user_id={$employee->id}")->assertForbidden();
    }

    public function test_only_the_owner_cancels_a_pending_leave(): void
    {
        $owner = $this->actAs(Role::EMPLOYEE, $this->branch);
        $id = $this->postJson('/api/leaves', ['kind' => 'sick', 'starts' => '2026-11-22', 'ends' => '2026-11-22', 'reason' => 'مراجعة'])->assertCreated()->json('id');
        $this->actAs(Role::EMPLOYEE, $this->branch);
        $this->postJson("/api/leaves/$id/cancel")->assertNotFound();
        Sanctum::actingAs($owner);
        $this->postJson("/api/leaves/$id/cancel")->assertOk()->assertJsonPath('status', 'cancelled');
        $this->postJson("/api/leaves/$id/cancel")->assertStatus(422);
    }

    public function test_attendance_fix_request_is_applied_as_a_manual_edit_when_approved(): void
    {
        $employee = $this->actAs(Role::EMPLOYEE, $this->branch);
        $this->postJson('/api/requests', ['kind' => 'attendance_fix', 'payload' => ['date' => '2026-11-30', 'check_in' => '08:00', 'reason' => 'نسيت']])->assertUnprocessable();
        $this->postJson('/api/requests', ['kind' => 'attendance_fix', 'payload' => ['date' => '2026-11-18', 'reason' => 'نسيت']])->assertUnprocessable();
        $id = $this->postJson('/api/requests', ['kind' => 'attendance_fix', 'payload' => ['date' => '2026-11-18', 'check_in' => '08:15', 'check_out' => '16:00', 'reason' => 'نسيت التسجيل']])
            ->assertCreated()->assertJsonPath('request.status', 'pending')->assertJsonPath('request.title', 'طلب تصحيح حضور')->json('request.id');
        $this->postJson('/api/requests', ['kind' => 'attendance_fix', 'payload' => ['date' => '2026-11-18', 'check_in' => '08:00', 'reason' => 'مكرر']])->assertStatus(422);
        $this->getJson('/api/requests')->assertOk()->assertJsonCount(1, 'requests');
        $this->postJson("/api/approvals/request/$id", ['decision' => 'approve'])->assertForbidden();

        $other = $this->actAs(Role::BRANCH_MANAGER, $this->makeBranch('البريج'));
        $this->getJson('/api/approvals')->assertOk()->assertJsonCount(0, 'items');
        $this->postJson("/api/approvals/request/$id", ['decision' => 'approve'])->assertForbidden();

        $this->actAs(Role::BRANCH_MANAGER, $this->branch);
        $item = collect($this->getJson('/api/approvals')->assertOk()->json('items'))->firstWhere('type', 'request');
        $this->assertSame(['type', 'id', 'title', 'employee', 'branch', 'created_at', 'summary', 'can', 'link', 'preview'], array_keys($item));
        $this->assertStringContainsString('يُعدَّل حضور يوم', $item['preview']['approve'][0]);
        $this->assertSame(['approve', 'reject'], $item['can']);
        $this->assertSame($employee->id, $item['employee']['id']);
        $this->postJson("/api/approvals/request/$id", ['decision' => 'approve', 'note' => 'تم'])->assertOk();

        $day = AttendanceDay::where('user_id', $employee->id)->where('date', '2026-11-18')->firstOrFail();
        $this->assertTrue($day->manually_edited);
        $this->assertSame(15, $day->late_minutes);
        $this->assertDatabaseHas('attendance_edits', ['attendance_day_id' => $day->id]);
        $this->assertDatabaseHas('employee_requests', ['id' => $id, 'status' => 'approved']);
        $this->getJson('/api/approvals')->assertJsonCount(0, 'items');
        Sanctum::actingAs($employee);
        $this->postJson("/api/requests/$id/cancel")->assertStatus(422);
    }

    public function test_letters_are_decided_by_hr_and_printed_for_the_owner(): void
    {
        $employee = $this->actAs(Role::EMPLOYEE, $this->branch);
        $employee->employee->update(['salary_amount' => 2500, 'salary_type' => 'monthly', 'job_title' => 'محصّل', 'hire_date' => '2025-03-01']);
        $cert = $this->postJson('/api/requests', ['kind' => 'salary_certificate', 'payload' => ['addressee' => 'بنك فلسطين', 'purpose' => 'فتح حساب']])->assertCreated()->json('request.id');
        $letter = $this->postJson('/api/requests', ['kind' => 'employment_letter', 'payload' => []])->assertCreated()->json('request.id');
        $this->getJson("/api/requests/$cert/document")->assertStatus(422);

        $this->actAs(Role::BRANCH_MANAGER, $this->branch);
        $this->assertNull(collect($this->getJson('/api/approvals')->json('items'))->firstWhere('id', $cert));
        $this->postJson("/api/approvals/request/$cert", ['decision' => 'approve'])->assertForbidden();

        $this->actAs(Role::HR);
        $this->postJson("/api/approvals/request/$cert", ['decision' => 'approve'])->assertOk();
        $this->postJson("/api/approvals/request/$letter", ['decision' => 'reject', 'note' => 'ناقص'])->assertOk();
        $this->getJson("/api/requests/$cert/document")->assertOk();

        Sanctum::actingAs($employee);
        $doc = $this->getJson("/api/requests/$cert/document")->assertOk()
            ->assertJsonPath('employee.job', 'محصّل')->assertJsonPath('employee.start_date', '2025-03-01')
            ->assertJsonPath('salary.amount', 2500)->assertJsonPath('addressee', 'بنك فلسطين');
        $this->assertMatchesRegularExpression('/^AF-2026-\d{5}$/', $doc->json('number'));
        $this->getJson("/api/requests/$letter/document")->assertStatus(422);
        $this->actAs(Role::EMPLOYEE, $this->branch);
        $this->getJson("/api/requests/$cert/document")->assertForbidden();
    }

    public function test_leaves_and_pay_batches_reach_the_right_inbox(): void
    {
        $this->actAs(Role::EMPLOYEE, $this->branch);
        $leave = $this->postJson('/api/leaves', ['kind' => 'sick', 'starts' => '2026-11-22', 'ends' => '2026-11-22', 'reason' => 'مراجعة'])->json('id');
        $hr = $this->actAs(Role::HR);
        $item = collect($this->getJson('/api/approvals')->json('items'))->firstWhere('type', 'leave');
        $this->assertSame($leave, $item['id']);
        $this->assertContains('escalate', $item['can']);
        $this->postJson("/api/approvals/leave/$leave", ['decision' => 'escalate'])->assertOk();

        $this->actAs(Role::MANAGEMENT);
        $item = collect($this->getJson('/api/approvals')->json('items'))->firstWhere('type', 'leave');
        $this->assertSame(['approve', 'reject'], $item['can']);
        $this->postJson("/api/approvals/leave/$leave", ['decision' => 'approve'])->assertOk();
        $this->assertDatabaseHas('leave_requests', ['id' => $leave, 'status' => 'approved']);

        $this->makeUser(Role::EMPLOYEE, $this->branch)->employee->update(['salary_type' => 'monthly', 'salary_amount' => 1000]);
        Sanctum::actingAs($hr);
        $batch = $this->postJson('/api/payroll/batches', ['month' => '2026-10', 'percent' => 100, 'branch_id' => $this->branch->id])->json('batch.id');
        $this->actAs(Role::BRANCH_MANAGER, $this->branch);
        $this->assertEmpty(collect($this->getJson('/api/approvals')->json('items'))->where('type', 'payroll_batch'));
        $this->actAs(Role::MANAGEMENT);
        $this->assertSame([$batch], collect($this->getJson('/api/approvals')->json('items'))->where('type', 'payroll_batch')->pluck('id')->all());
        $this->postJson("/api/approvals/payroll_batch/$batch", ['decision' => 'reject'])->assertStatus(422);
        $this->postJson("/api/approvals/payroll_batch/$batch", ['decision' => 'approve'])->assertOk();
        $this->assertDatabaseHas('payroll_batches', ['id' => $batch, 'status' => 'approved']);
    }

    public function test_payslip_acknowledgement_and_objection(): void
    {
        $employee = $this->makeUser(Role::EMPLOYEE, $this->branch);
        $employee->employee->update(['salary_type' => 'monthly', 'salary_amount' => 1000]);
        $hr = $this->actAs(Role::HR);
        $batch = $this->postJson('/api/payroll/batches', ['month' => '2026-10', 'percent' => 100, 'branch_id' => $this->branch->id])->json('batch.id');
        $item = DB::table('payroll_items')->where('batch_id', $batch)->value('id');

        Sanctum::actingAs($employee);
        $this->postJson("/api/payroll/mine/$item/acknowledge")->assertStatus(422);
        $this->actAs(Role::MANAGEMENT);
        $this->postJson("/api/payroll/batches/$batch/approve")->assertOk();

        $this->actAs(Role::EMPLOYEE, $this->branch);
        $this->postJson("/api/payroll/mine/$item/acknowledge")->assertNotFound();
        Sanctum::actingAs($employee);
        $this->postJson("/api/payroll/mine/$item/acknowledge")->assertOk()->assertJsonPath('item.objection', null);
        $this->postJson("/api/payroll/mine/$item/objection", ['note' => 'لم يُحسب العمل الإضافي'])->assertOk()->assertJsonPath('item.objection.status', 'open');
        $this->postJson("/api/payroll/mine/$item/objection", ['note' => 'مرة ثانية'])->assertStatus(422);
        $this->getJson('/api/payroll/mine')->assertJsonPath('items.0.objection.note', 'لم يُحسب العمل الإضافي');
        $this->assertNotNull($this->getJson('/api/me/home')->json('last_payslip.acknowledged_at'));

        $this->actAs(Role::BRANCH_MANAGER, $this->branch);
        $this->postJson("/api/payroll/items/$item/objection/resolve", ['note' => 'تمت المراجعة'])->assertForbidden();
        Sanctum::actingAs($hr);
        $this->assertSame(['resolve'], collect($this->getJson('/api/approvals')->json('items'))->firstWhere('type', 'payslip_objection')['can']);
        $this->postJson("/api/payroll/items/$item/objection/resolve", ['note' => 'تمت المراجعة، الحساب صحيح'])->assertOk()
            ->assertJsonPath('item.objection.status', 'resolved')->assertJsonPath('item.objection.reply', 'تمت المراجعة، الحساب صحيح');
        $this->postJson("/api/approvals/payslip_objection/$item", ['decision' => 'resolve', 'note' => 'مكرر'])->assertStatus(422);
    }

    public function test_my_documents_and_contact(): void
    {
        $me = $this->actAs(Role::EMPLOYEE, $this->branch);
        $other = $this->makeUser(Role::EMPLOYEE, $this->branch);
        $mine = EmployeeAttachment::create(['employee_id' => $me->employee->id, 'type' => EmployeeAttachment::TYPES[0], 'path' => 'x/a.pdf', 'original_name' => 'هوية.pdf', 'mime' => 'application/pdf', 'size' => 10]);
        EmployeeAttachment::create(['employee_id' => $other->employee->id, 'type' => EmployeeAttachment::TYPES[0], 'path' => 'x/b.pdf', 'original_name' => 'غيري.pdf', 'mime' => 'application/pdf', 'size' => 10]);
        $this->getJson('/api/me/documents')->assertOk()->assertJsonCount(1, 'documents')
            ->assertJsonPath('documents.0.url', "/api/employees/{$me->id}/attachments/{$mine->id}");
        $this->patchJson('/api/me/contact', ['email' => 'not-an-email'])->assertUnprocessable();
        $this->patchJson('/api/me/contact', ['email' => 'me@example.com', 'phone' => '0591234567', 'name' => 'اسم آخر'])->assertOk()
            ->assertJsonPath('email', 'me@example.com');
        $this->assertSame($me->name, User::find($me->id)->name);
        $this->assertDatabaseHas('audit_logs', ['action' => 'employee.contact']);
    }

    public function test_advance_and_complaint_reach_who_runs_payroll_and_employees(): void
    {
        $this->actAs(Role::EMPLOYEE, $this->branch);
        $this->postJson('/api/requests', ['kind' => 'advance', 'payload' => ['amount' => 0, 'reason' => 'x']])->assertUnprocessable();
        $this->postJson('/api/requests', ['kind' => 'advance', 'payload' => ['amount' => 300, 'installments' => 3, 'reason' => 'ظرف طارئ']])->assertCreated()
            ->assertJsonPath('request.title', 'طلب سلفة');
        $this->postJson('/api/requests', ['kind' => 'complaint', 'payload' => ['subject' => 'تأخر الراتب', 'details' => 'تأخر الراتب أسبوعاً']])->assertCreated()
            ->assertJsonPath('request.title', 'شكوى');

        // The advance goes to whoever runs payroll (payroll.manage), the complaint to whoever manages employees.
        $this->actAs(Role::HR);
        $kinds = collect($this->getJson('/api/approvals')->assertOk()->json('items'))->pluck('title')->all();
        $this->assertContains('طلب سلفة', $kinds);
        $this->assertContains('شكوى', $kinds);

        $this->actAs(Role::BRANCH_MANAGER, $this->branch);
        $kinds = collect($this->getJson('/api/approvals')->json('items') ?? [])->pluck('title')->all();
        $this->assertNotContains('طلب سلفة', $kinds);
    }
}
