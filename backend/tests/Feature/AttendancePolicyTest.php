<?php

namespace Tests\Feature;

use App\Models\Branch;
use App\Models\Holiday;
use App\Models\Role;
use App\Models\WorkSchedule;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class AttendancePolicyTest extends TestCase
{
    private Branch $branch;

    protected function setUp(): void
    {
        parent::setUp();
        $this->branch = $this->makeBranch('مخيم 2');
        WorkSchedule::create([
            'branch_id' => $this->branch->id, 'name' => 'عادي', 'start_time' => '08:00', 'end_time' => '16:00',
            'grace_minutes' => null, 'work_days' => WorkSchedule::ALL_DAYS, 'is_default' => true,
        ]);
    }

    private function at(string $when): void
    {
        $this->travelTo(CarbonImmutable::parse($when, 'Asia/Gaza'));
    }

    private function policy(array $change = []): array
    {
        return array_replace([
            'grace_minutes' => 10, 'out_after_minutes' => 60, 'repeat_minutes' => 2, 'offline_max_hours' => 48,
            'absent_after' => null, 'early_leave_minutes' => 15, 'overtime_after_minutes' => 15,
        ], $change);
    }

    public function test_hr_reads_and_changes_the_policy_and_others_cannot(): void
    {
        $this->actAs(Role::HR);
        $this->getJson('/api/settings/attendance-policy')->assertOk()
            ->assertJsonPath('policy.grace_minutes', 10)->assertJsonPath('defaults.out_after_minutes', 60);
        $this->putJson('/api/settings/attendance-policy', $this->policy(['grace_minutes' => 300]))->assertUnprocessable();
        $this->putJson('/api/settings/attendance-policy', $this->policy(['grace_minutes' => 20, 'absent_after' => 120]))->assertOk()
            ->assertJsonPath('policy.grace_minutes', 20)->assertJsonPath('policy.absent_after', 120);
        $this->assertDatabaseHas('audit_logs', ['action' => 'attendance.policy']);

        foreach ([[Role::BRANCH_MANAGER, $this->branch], [Role::MANAGEMENT, null], [Role::EMPLOYEE, $this->branch]] as [$role, $branch]) {
            $this->actAs($role, $branch);
            $this->getJson('/api/settings/attendance-policy')->assertForbidden();
            $this->putJson('/api/settings/attendance-policy', $this->policy())->assertForbidden();
        }
    }

    public function test_grace_follows_the_policy_unless_the_schedule_sets_its_own(): void
    {
        $this->actAs(Role::HR);
        $this->putJson('/api/settings/attendance-policy', $this->policy(['grace_minutes' => 30]))->assertOk();
        $this->actAs(Role::EMPLOYEE, $this->branch);
        $this->at('2026-11-26 08:20');
        $this->postJson('/api/attendance/punch', ['method' => 'app'])->assertJsonPath('day.late_minutes', 0);

        WorkSchedule::query()->update(['grace_minutes' => 5]);
        $this->actAs(Role::EMPLOYEE, $this->branch);
        $this->postJson('/api/attendance/punch', ['method' => 'app'])->assertJsonPath('day.late_minutes', 20);
    }

    public function test_out_after_minutes_comes_from_the_policy(): void
    {
        $this->actAs(Role::HR);
        $this->putJson('/api/settings/attendance-policy', $this->policy(['out_after_minutes' => 10]))->assertOk();
        $this->actAs(Role::EMPLOYEE, $this->branch);
        $this->at('2026-11-26 08:00');
        $this->postJson('/api/attendance/punch', ['method' => 'app'])->assertJsonPath('status', 'in');
        $this->at('2026-11-26 08:15');
        $this->postJson('/api/attendance/punch', ['method' => 'app'])->assertJsonPath('status', 'out');
    }

    public function test_home_summary_and_my_detailed_log(): void
    {
        $this->at('2026-11-26 07:55');
        $me = $this->actAs(Role::EMPLOYEE, $this->branch);
        DB::table('leave_balances')->insert(['user_id' => $me->id, 'leave_type_id' => DB::table('leave_types')->where('code', 'annual')->value('id'), 'year' => 2026, 'entitled' => 14]);
        $this->postJson('/api/attendance/punch', ['method' => 'app'])->assertJsonPath('status', 'in');
        $this->postJson('/api/leaves', ['kind' => 'sick', 'starts' => '2026-11-29', 'ends' => '2026-11-29', 'reason' => 'مراجعة طبية'])->assertSuccessful();

        $this->at('2026-11-26 12:00');
        $home = $this->getJson('/api/me/home')->assertOk()
            ->assertJsonPath('schedule.start', '08:00')->assertJsonPath('schedule.grace_minutes', 10)
            ->assertJsonPath('today.in', '07:55')->assertJsonPath('today.status', 'present')
            ->assertJsonPath('last_punch.kind', 'in')->assertJsonPath('last_punch.source', 'app')
            ->assertJsonPath('pending_requests', 1)
            ->assertJsonPath('leave_balances.0.entitled', 14)->assertJsonPath('leave_balances.0.available', 14)
            ->assertJsonPath('last_payslip', null)
            ->assertJsonPath('recent_requests.0.kind', 'sick')->assertJsonPath('recent_requests.0.status', 'pending')
            ->assertJsonCount(30, 'month');
        $month = collect($home->json('month'))->keyBy('date');
        $this->assertSame('absent', $month['2026-11-25']['status']);
        $this->assertSame('leave_pending', $month['2026-11-29']['status']);
        $this->assertSame('future', $month['2026-11-28']['status']);

        $mine = $this->getJson('/api/attendance/me')->assertOk()
            ->assertJsonPath('recent_punches.0.kind', 'in')->assertJsonPath('recent_punches.0.source', 'app')
            ->assertJsonCount(30, 'summary');
        $today = collect($mine->json('summary'))->firstWhere('date', '2026-11-26');
        $this->assertSame(['date', 'status', 'schedule', 'shift', 'in', 'out', 'worked_min', 'required_min', 'late_min', 'early_min', 'overtime_min', 'note'], array_keys($today));
        $this->assertSame(480, $today['required_min']);
    }

    public function test_monthly_matrix_statuses_scope_and_filters(): void
    {
        $other = $this->makeBranch('البريج');
        $this->at('2026-11-10 08:00');
        $late = $this->makeUser(Role::EMPLOYEE, $this->branch, ['name' => 'سامي المتأخر']);
        $late->employee->update(['hire_date' => '2026-11-03']);
        $this->makeUser(Role::EMPLOYEE, $other, ['name' => 'موظف البريج']);
        Holiday::create(['branch_id' => null, 'date' => '2026-11-05', 'name' => 'عطلة رسمية']);
        $this->actingAs($late);
        $this->at('2026-11-04 08:40');
        $this->postJson('/api/attendance/punch', ['method' => 'app'])->assertJsonPath('status', 'in');
        $this->at('2026-11-06 08:00');
        $this->postJson('/api/attendance/punch', ['method' => 'app'])->assertJsonPath('status', 'in');
        $this->at('2026-11-06 14:00');
        $this->postJson('/api/attendance/punch', ['method' => 'app'])->assertJsonPath('status', 'out');
        $this->at('2026-11-10 12:00');

        $this->actAs(Role::HR);
        DB::enableQueryLog();
        $res = $this->getJson('/api/attendance/matrix?month=2026-11')->assertOk()
            ->assertJsonPath('month', '2026-11')->assertJsonCount(30, 'days')
            ->assertJsonPath('days.4.holiday', 'عطلة رسمية');
        $this->assertLessThan(25, count(DB::getQueryLog()));
        $this->assertCount(2, $res->json('rows'));
        $row = collect($res->json('rows'))->firstWhere('user.id', $late->id);
        $cells = collect($row['cells'])->keyBy('date');
        $this->assertSame('off', $cells['2026-11-02']['status']);
        $this->assertSame('missing', $cells['2026-11-04']['status']);
        $this->assertSame(40, $cells['2026-11-04']['late_min']);
        $this->assertSame('holiday', $cells['2026-11-05']['status']);
        $this->assertSame('present', $cells['2026-11-06']['status']);
        $this->assertSame('absent', $cells['2026-11-09']['status']);
        $this->assertSame('future', $cells['2026-11-11']['status']);
        $this->assertSame(['date', 'status', 'in', 'out', 'late_min', 'note'], array_keys($cells['2026-11-06']));
        $this->assertSame(2, $row['totals']['present']);
        $this->assertSame(1, $row['totals']['missing']);
        $this->assertSame(40, $row['totals']['late_minutes']);
        $this->assertSame(360, $row['totals']['worked_minutes']);

        $this->getJson('/api/attendance/matrix?month=2026-11&q=سامي')->assertOk()->assertJsonCount(1, 'rows');
        $this->getJson('/api/attendance/matrix?month=2026-11&branch_id='.$other->id)->assertOk()->assertJsonCount(1, 'rows');

        $this->actAs(Role::BRANCH_MANAGER, $this->branch);
        $mine = $this->getJson('/api/attendance/matrix?month=2026-11')->assertOk();
        $this->assertNotContains('موظف البريج', collect($mine->json('rows'))->pluck('user.name'));
        $this->getJson('/api/attendance/matrix?month=2026-11&branch_id='.$other->id)->assertForbidden();
        $this->actAs(Role::EMPLOYEE, $this->branch);
        $this->getJson('/api/attendance/matrix?month=2026-11')->assertForbidden();
    }
}
