<?php

namespace Tests\Feature;

use App\Models\Branch;
use App\Models\Department;
use App\Models\Role;
use App\Models\Task;
use App\Models\User;
use App\Models\WorkSchedule;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class NotificationsDirectoryTest extends TestCase
{
    private Branch $branch;

    protected function setUp(): void
    {
        parent::setUp();
        $this->branch = $this->makeBranch('مخيم 2');
        WorkSchedule::create(['branch_id' => $this->branch->id, 'name' => 'عادي', 'start_time' => '08:00', 'end_time' => '16:00', 'work_days' => WorkSchedule::ALL_DAYS, 'is_default' => true]);
        $this->travelTo(CarbonImmutable::parse('2026-11-20 10:00', 'Asia/Gaza'));
    }

    public function test_branch_manager_gets_everything_head_office_only_important_and_the_owner_the_decision(): void
    {
        $manager = $this->makeUser(Role::BRANCH_MANAGER, $this->branch);
        $hr = $this->makeUser(Role::HR);
        $otherManager = $this->makeUser(Role::BRANCH_MANAGER, $this->makeBranch('البريج'));
        $employee = $this->actAs(Role::EMPLOYEE, $this->branch);
        $id = $this->postJson('/api/leaves', ['kind' => 'sick', 'starts' => '2026-11-22', 'ends' => '2026-11-22', 'reason' => 'مراجعة'])->assertCreated()->json('id');

        $this->assertSame(0, DB::table('notifications')->where('user_id', $employee->id)->count());
        $this->assertSame(1, DB::table('notifications')->where('user_id', $manager->id)->where('kind', 'leave.requested')->count());
        // HR runs requests company-wide, so the new request reaches them too, linked straight to its preview.
        $this->assertSame(1, DB::table('notifications')->where('user_id', $hr->id)->where('kind', 'leave.requested')->where('link', '/requests?open=leave-'.$id)->count());
        $this->assertSame(0, DB::table('notifications')->where('user_id', $otherManager->id)->count());

        Sanctum::actingAs($hr);
        $this->patchJson("/api/leaves/$id", ['action' => 'rejected', 'note' => 'لا يوجد تقرير'])->assertOk();
        Sanctum::actingAs($employee);
        $this->getJson('/api/notifications/count')->assertOk()->assertJsonPath('unread', 1)->assertJsonPath('important_unread', 0);
        $list = $this->getJson('/api/notifications?unread=1')->assertOk()->assertJsonPath('data.0.kind', 'leave.decided')
            ->assertJsonPath('data.0.body', 'لا يوجد تقرير')->assertJsonPath('meta.total', 1);
        $this->assertSame(['id', 'kind', 'title', 'body', 'link', 'level', 'read_at', 'created_at'], array_keys($list->json('data.0')));
        $this->postJson('/api/notifications/'.$list->json('data.0.id').'/read')->assertOk()->assertJsonPath('unread', 0);
        $this->postJson('/api/notifications/'.DB::table('notifications')->where('user_id', $manager->id)->value('id').'/read')->assertNotFound();

        // An important event reaches head office too, and not the person who caused it.
        Sanctum::actingAs($hr);
        $this->postJson("/api/employees/{$employee->id}/status", ['status' => 'suspended', 'reason' => 'تحقيق'])->assertOk();
        $this->assertSame(1, DB::table('notifications')->where('user_id', $manager->id)->where('kind', 'employee.status')->where('level', 'important')->count());
        $this->assertSame(0, DB::table('notifications')->where('user_id', $hr->id)->where('kind', 'employee.status')->count());
        $management = $this->makeUser(Role::MANAGEMENT);
        Sanctum::actingAs($management);
        $this->getJson('/api/notifications/count')->assertJsonPath('unread', 0);
        Sanctum::actingAs($manager);
        $this->postJson('/api/notifications/read-all')->assertOk()->assertJsonPath('unread', 0);
    }

    public function test_scan_sends_late_report_and_overdue_task_once(): void
    {
        $manager = $this->makeUser(Role::BRANCH_MANAGER, $this->branch);
        $management = $this->makeUser(Role::MANAGEMENT);
        $type = DB::table('task_types')->value('id') ?? DB::table('task_types')->insertGetId(['name' => 'صيانة', 'is_active' => true]);
        Task::create(['branch_id' => $this->branch->id, 'number' => 1, 'task_type_id' => $type, 'status' => 'sent', 'expected_minutes' => 30,
            'sent_at' => now()->subHours(3), 'link_token' => str_repeat('a', 40)]);
        $this->travelTo(CarbonImmutable::parse('2026-11-20 13:00', 'Asia/Gaza'));
        $this->artisan('app:notify-scan')->assertSuccessful();
        $this->artisan('app:notify-scan')->assertSuccessful();
        $this->assertSame(2, DB::table('notifications')->where('user_id', $management->id)->where('kind', 'report.late')->count());
        $this->assertSame(1, DB::table('notifications')->where('user_id', $manager->id)->where('kind', 'task.overdue')->count());
        $this->assertSame(0, DB::table('notifications')->where('user_id', $management->id)->where('kind', 'task.overdue')->count());
    }

    public function test_org_chart_by_scope(): void
    {
        $dep = Department::create(['name' => 'الفنيون']);
        $manager = $this->makeUser(Role::BRANCH_MANAGER, $this->branch, ['name' => 'مدير المخيم']);
        $this->branch->update(['manager_user_id' => $manager->id]);
        $tech = $this->makeUser(Role::EMPLOYEE, $this->branch, ['name' => 'فني أول']);
        $tech->employee->update(['department_id' => $dep->id, 'job_title' => 'فني']);
        $this->makeUser(Role::EMPLOYEE, $this->makeBranch('البريج'), ['name' => 'موظف البريج']);
        $this->actAs(Role::MANAGEMENT);
        $chart = $this->getJson('/api/org-chart')->assertOk()->assertJsonPath('name', 'الإدارة العامة');
        $this->assertCount(2, $chart->json('branches'));
        $camp = collect($chart->json('branches'))->firstWhere('id', $this->branch->id);
        $this->assertSame('مدير المخيم', $camp['manager']['name']);
        $this->assertSame(['id', 'name', 'job', 'avatar_url', 'status'], array_keys($camp['departments'][0]['employees'][0]));
        $this->assertSame('الفنيون', $camp['departments'][0]['name']);
        $this->assertNotEmpty($chart->json('people'));

        Sanctum::actingAs($manager);
        $own = $this->getJson('/api/org-chart')->assertOk();
        $this->assertSame([$this->branch->id], collect($own->json('branches'))->pluck('id')->all());
        $this->actAs(Role::EMPLOYEE, $this->branch);
        $this->getJson('/api/org-chart')->assertForbidden();
    }

    public function test_search_respects_permissions(): void
    {
        $this->makeUser(Role::EMPLOYEE, $this->branch, ['name' => 'خالد المخيم']);
        $this->makeUser(Role::EMPLOYEE, $this->makeBranch('البريج'), ['name' => 'خالد البريج']);
        $this->actAs(Role::HR);
        $this->getJson('/api/search?q=خ')->assertUnprocessable();
        $res = $this->getJson('/api/search?q=خالد')->assertOk();
        $this->assertCount(2, $res->json('employees'));
        $this->assertSame(['id', 'name', 'code', 'branch'], array_keys($res->json('employees.0')));
        $this->assertSame(['employees', 'branches', 'tasks', 'messages'], array_keys($res->json()));
        $this->getJson('/api/search?q=البريج')->assertJsonPath('branches.0.name', 'البريج');

        $this->actAs(Role::BRANCH_MANAGER, $this->branch);
        $this->assertSame(['خالد المخيم'], collect($this->getJson('/api/search?q=خالد')->json('employees'))->pluck('name')->all());
        $this->actAs(Role::EMPLOYEE, $this->branch);
        $this->getJson('/api/search?q=خالد')->assertOk()->assertJsonCount(0, 'employees')->assertJsonCount(0, 'branches');
    }

    public function test_offboarding_preview_and_end_of_service(): void
    {
        $employee = $this->makeUser(Role::EMPLOYEE, $this->branch, ['name' => 'سعيد']);
        $employee->employee->update(['hire_date' => '2026-01-01']);
        DB::table('leave_balances')->insert(['user_id' => $employee->id, 'leave_type_id' => DB::table('leave_types')->where('code', 'annual')->value('id'), 'year' => 2026, 'entitled' => 14]);
        $this->actAs(Role::BRANCH_MANAGER, $this->branch);
        $this->getJson("/api/employees/{$employee->id}/offboarding")->assertForbidden();
        $this->actAs(Role::EMPLOYEE, $this->branch);
        $this->getJson("/api/employees/{$employee->id}/offboarding")->assertForbidden();

        $this->actAs(Role::HR);
        $preview = $this->getJson("/api/employees/{$employee->id}/offboarding?last_day=2026-11-30")->assertOk()
            ->assertJsonPath('unpaid.from', '2026-01-01')->assertJsonPath('unpaid.to', '2026-11-30')
            ->assertJsonPath('leave.remaining', 14)->assertJsonPath('advances_remaining', 0)->assertJsonPath('custody.seals_in_hand', 0);
        $this->assertArrayHasKey('resignation', $preview->json('reasons'));
        $this->postJson("/api/employees/{$employee->id}/offboarding", ['last_day' => '2026-11-30', 'reason' => 'fired'])->assertUnprocessable();
        $this->postJson("/api/employees/{$employee->id}/offboarding", ['last_day' => '2026-11-30', 'reason' => 'resignation', 'note' => 'ظروف عائلية'])->assertOk()
            ->assertJsonPath('employee.status', 'terminated')->assertJsonPath('employee.last_day', '2026-11-30')->assertJsonPath('employee.exit_reason', 'resignation');
        $this->assertFalse(User::find($employee->id)->is_active);
        $this->assertDatabaseHas('employee_status_log', ['to_status' => 'terminated', 'reason' => 'استقالة: ظروف عائلية']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'employee.offboarded']);
        $this->postJson("/api/employees/{$employee->id}/offboarding", ['last_day' => '2026-11-30', 'reason' => 'other'])->assertStatus(422);
    }

    public function test_one_permission_flips_for_a_role_and_for_a_person(): void
    {
        $role = Role::where('key', Role::BRANCH_MANAGER)->first();
        $this->actAs(Role::SUPER_ADMIN);
        $this->putJson("/api/permissions/roles/{$role->id}/seals.manage", ['scope' => null])->assertOk();
        $this->assertDatabaseMissing('role_permissions', ['role_id' => $role->id, 'permission_id' => DB::table('permissions')->where('key', 'seals.manage')->value('id')]);
        $this->putJson("/api/permissions/roles/{$role->id}/seals.manage", ['scope' => 'branch'])->assertOk();
        $this->assertDatabaseHas('role_permissions', ['role_id' => $role->id, 'scope' => 'branch', 'permission_id' => DB::table('permissions')->where('key', 'seals.manage')->value('id')]);
        $this->putJson("/api/permissions/roles/{$role->id}/nothing.here", ['scope' => 'all'])->assertUnprocessable();

        $person = $this->makeUser(Role::EMPLOYEE, $this->branch);
        $this->putJson("/api/permissions/users/{$person->id}/tasks.view", ['effect' => 'allow', 'scope' => 'own'])->assertOk()
            ->assertJsonPath('overrides.0.key', 'tasks.view')->assertJsonPath('overrides.0.scope', 'own');
        $this->putJson("/api/permissions/users/{$person->id}/seals.view", ['effect' => 'deny'])->assertOk()->assertJsonCount(2, 'overrides');
        $this->putJson("/api/permissions/users/{$person->id}/tasks.view", ['effect' => null])->assertOk()->assertJsonCount(1, 'overrides');

        $this->actAs(Role::BRANCH_MANAGER, $this->branch);
        $this->putJson("/api/permissions/roles/{$role->id}/seals.manage", ['scope' => null])->assertForbidden();
    }
}
