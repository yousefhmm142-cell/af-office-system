<?php

namespace Tests\Feature;

use App\Models\Role;
use App\Models\WorkSchedule;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class QualityFixesTest extends TestCase
{
    public function test_management_reaches_attendance_policy_and_holidays_by_default(): void
    {
        $this->actAs(Role::MANAGEMENT);
        $this->getJson('/api/settings/attendance-policy')->assertOk();
        $this->putJson('/api/settings/attendance-policy', [
            'grace_minutes' => 15, 'out_after_minutes' => 60, 'repeat_minutes' => 2, 'offline_max_hours' => 48,
            'absent_after' => null, 'early_leave_minutes' => 15, 'overtime_after_minutes' => 15,
        ])->assertOk()->assertJsonPath('policy.grace_minutes', 15);
        $this->postJson('/api/holidays', ['date' => '2026-12-25', 'name' => 'عطلة تجريبية'])->assertSuccessful();
        $this->actAs(Role::FINANCE);
        $this->getJson('/api/settings/attendance-policy')->assertForbidden();
        $this->postJson('/api/holidays', ['date' => '2026-12-26', 'name' => 'عطلة أخرى'])->assertForbidden();
    }

    public function test_offboarding_without_a_note(): void
    {
        $branch = $this->makeBranch();
        $employee = $this->makeUser(Role::EMPLOYEE, $branch);
        $this->actAs(Role::HR);
        $this->postJson("/api/employees/{$employee->id}/offboarding", ['last_day' => '2026-11-30', 'reason' => 'contract_end'])->assertOk()
            ->assertJsonPath('employee.status', 'terminated');
        $this->assertDatabaseHas('employee_status_log', ['to_status' => 'terminated', 'reason' => 'انتهاء العقد']);
    }

    public function test_a_branch_manager_out_of_service_gets_no_notices(): void
    {
        $branch = $this->makeBranch();
        WorkSchedule::create(['branch_id' => $branch->id, 'name' => 'عادي', 'start_time' => '08:00', 'end_time' => '16:00', 'work_days' => WorkSchedule::ALL_DAYS, 'is_default' => true]);
        $this->travelTo(CarbonImmutable::parse('2026-11-20 10:00', 'Asia/Gaza'));
        $old = $this->makeUser(Role::BRANCH_MANAGER, $branch);
        $old->employee->update(['status' => 'terminated']);
        $branch->update(['manager_user_id' => $old->id]);
        $inactive = $this->makeUser(Role::EMPLOYEE, $branch, ['is_active' => false]);
        $this->makeBranch('البريج')->update(['manager_user_id' => $inactive->id]);
        $current = $this->makeUser(Role::BRANCH_MANAGER, $branch);
        $this->actAs(Role::EMPLOYEE, $branch);
        $this->postJson('/api/leaves', ['kind' => 'sick', 'starts' => '2026-11-22', 'ends' => '2026-11-22', 'reason' => 'مراجعة'])->assertCreated();
        $this->assertSame(0, DB::table('notifications')->where('user_id', $old->id)->count());
        $this->assertSame(0, DB::table('notifications')->where('user_id', $inactive->id)->count());
        $this->assertSame(1, DB::table('notifications')->where('user_id', $current->id)->count());
    }

    public function test_permission_hours_in_the_inbox_use_the_12_hour_clock(): void
    {
        $branch = $this->makeBranch();
        WorkSchedule::create(['branch_id' => $branch->id, 'name' => 'عادي', 'start_time' => '08:00', 'end_time' => '16:00', 'work_days' => WorkSchedule::ALL_DAYS, 'is_default' => true]);
        $this->travelTo(CarbonImmutable::parse('2026-11-20 10:00', 'Asia/Gaza'));
        $this->actAs(Role::EMPLOYEE, $branch);
        $this->postJson('/api/leaves', ['kind' => 'permission', 'starts' => '2026-11-22', 'ends' => '2026-11-22', 'from_time' => '09:00', 'to_time' => '13:30', 'reason' => 'مراجعة'])->assertCreated();
        $this->actAs(Role::HR);
        $this->assertSame('2026-11-22 9:00 ص – 1:30 م', $this->getJson('/api/approvals')->json('items.0.summary'));
    }
}
