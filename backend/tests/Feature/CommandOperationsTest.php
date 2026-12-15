<?php

namespace Tests\Feature;

use App\Models\AttendanceDay;
use App\Models\Role;
use App\Models\WorkSchedule;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class CommandOperationsTest extends TestCase
{
    public function test_only_the_general_manager_and_system_administrator_receive_operations(): void
    {
        $this->actAs(Role::BRANCH_MANAGER, $this->makeBranch('النصيرات'));
        $this->getJson('/api/command/center')->assertOk()->assertJsonPath('gm', null);
        foreach ([Role::MANAGEMENT, Role::SUPER_ADMIN, Role::HR] as $role) {
            $this->actAs($role);
            $this->getJson('/api/command/center')->assertOk()->assertJsonStructure(['gm' => ['generation', 'tasks', 'exceptions', 'health', 'trends']]);
        }
    }

    public function test_fuel_load_and_health_use_submitted_figures(): void
    {
        $this->travelTo(CarbonImmutable::parse('2026-11-29 13:00', config('app.business_timezone')));
        $branch = $this->makeBranch('البريج');
        $manager = $this->actAs(Role::MANAGEMENT);
        $generator = DB::table('generation_generators')->insertGetId([
            'branch_id' => $branch->id, 'name' => 'مولد 1', 'brand' => 'تجريبي', 'capacity_kva' => 100,
        ]);
        $figures = ['fuel' => [['closingBalance' => 100, 'consumption' => 100]], 'generators' => [
            ['generatorId' => $generator, 'didRun' => true, 'loadUnit' => 'A', 'loads' => [130, null, null]],
        ]];
        DB::table('generation_reports')->insert([
            'branch_id' => $branch->id, 'report_date' => '2026-11-28', 'status' => 'submitted',
            'created_by' => $manager->id, 'figures' => json_encode($figures),
        ]);
        DB::table('generation_reports')->insert([
            'branch_id' => $branch->id, 'report_date' => '2026-11-29', 'status' => 'draft',
            'created_by' => $manager->id, 'figures' => json_encode(['fuel' => [['closingBalance' => 900, 'consumption' => 1]]]),
        ]);

        $result = $this->getJson('/api/command/center')->assertOk()
            ->assertJsonPath('gm.generation.0.report', 'draft')
            ->assertJsonPath('gm.generation.0.fuel.days_left', 1)
            ->assertJsonPath('gm.generation.0.fuel.critical', true)
            ->assertJsonPath('gm.generation.0.load.peak_pct', 90)
            ->assertJsonPath('gm.generation.0.load.over_safe', true)
            ->assertJsonPath('gm.health.score', 75);
        $this->assertContains('فرع البريج: الوقود يكفي 1 يوم', $result->json('gm.health.reasons'));
        $reportPath = "/api/command/operations/{$branch->id}/generation";
        $this->getJson("$reportPath/2026-11-28")->assertOk()->assertJsonPath('figures.generators.0.loads.0', 130);
        $this->getJson("$reportPath/2026-11-29")->assertNotFound();
        $this->actAs(Role::FINANCE);
        $this->getJson("$reportPath/2026-11-28")->assertForbidden();
    }

    public function test_early_checkout_uses_the_branch_schedule_and_threshold(): void
    {
        $this->travelTo(CarbonImmutable::parse('2026-11-29 13:00', config('app.business_timezone')));
        $branch = $this->makeBranch();
        WorkSchedule::create(['branch_id' => $branch->id, 'name' => 'الدوام الأساسي', 'start_time' => '07:30', 'end_time' => '15:30',
            'work_days' => [1, 2, 3, 4, 5, 6, 7], 'is_default' => true]);
        $employee = $this->makeUser(Role::EMPLOYEE, $branch);
        $employee->employee->update(['tracks_attendance' => true]);
        foreach (['2026-11-27' => '15:00', '2026-11-28' => '15:20'] as $date => $checkout) {
            AttendanceDay::create(['branch_id' => $branch->id, 'user_id' => $employee->id, 'date' => $date,
                'check_in' => CarbonImmutable::parse("$date 07:30", config('app.business_timezone'))->utc(),
                'check_out' => CarbonImmutable::parse("$date $checkout", config('app.business_timezone'))->utc()]);
        }
        $this->actAs(Role::MANAGEMENT);
        $this->getJson('/api/command/center')->assertOk()
            ->assertJsonPath('gm.exceptions.early.people.0.user_id', $employee->id)
            ->assertJsonPath('gm.exceptions.early.people.0.times', 1);
    }

    public function test_final_leave_decision_records_its_optional_note(): void
    {
        $branch = $this->makeBranch();
        $worker = $this->makeUser(Role::EMPLOYEE, $branch);
        $id = DB::table('leave_requests')->insertGetId([
            'branch_id' => $branch->id, 'user_id' => $worker->id, 'kind' => 'other',
            'starts' => '2026-12-01', 'ends' => '2026-12-01', 'reason' => 'سفر', 'status' => 'escalated',
        ]);
        $this->actAs(Role::MANAGEMENT);
        $this->patchJson("/api/leaves/$id", ['action' => 'rejected', 'note' => 'يرجى تعديل التاريخ'])->assertOk();
        $this->assertDatabaseHas('audit_logs', ['action' => 'leave.decision', 'subject_id' => $worker->id, 'reason' => 'يرجى تعديل التاريخ']);
    }
}
