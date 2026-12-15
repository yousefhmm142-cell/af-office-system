<?php

namespace Tests\Feature;

use App\Models\Branch;
use App\Models\Role;
use App\Models\User;
use App\Models\WorkSchedule;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/**
 * Edge cases of the self-service, approvals, notifications, attendance matrix,
 * offboarding and permission toggles: two branches, forbidden roles, other people's records.
 */
class BoundaryTest extends TestCase
{
    private Branch $camp;

    private Branch $bureij;

    protected function setUp(): void
    {
        parent::setUp();
        $this->camp = $this->makeBranch('مخيم 2');
        $this->bureij = $this->makeBranch('البريج');
        foreach ([$this->camp, $this->bureij] as $b) {
            WorkSchedule::create(['branch_id' => $b->id, 'name' => 'عادي', 'start_time' => '08:00', 'end_time' => '16:00', 'work_days' => WorkSchedule::ALL_DAYS, 'is_default' => true]);
        }
        $this->travelTo(CarbonImmutable::parse('2026-11-20 10:00', 'Asia/Gaza'));
    }

    private function sickLeave(User $user): int
    {
        Sanctum::actingAs($user);

        return $this->postJson('/api/leaves', ['kind' => 'sick', 'starts' => '2026-11-22', 'ends' => '2026-11-22', 'reason' => 'مراجعة'])->assertCreated()->json('id');
    }

    private function overtime(User $user, string $date = '2026-11-19'): int
    {
        Sanctum::actingAs($user);

        return $this->postJson('/api/requests', ['kind' => 'overtime', 'payload' => ['date' => $date, 'minutes' => 60, 'reason' => 'صيانة طارئة']])
            ->assertCreated()->json('request.id');
    }

    private function notices(User $user, ?string $kind = null): int
    {
        return DB::table('notifications')->where('user_id', $user->id)->when($kind, fn ($q) => $q->where('kind', $kind))->count();
    }

    // ---------------- Two branches ----------------

    public function test_a_branch_manager_cannot_see_or_decide_the_other_branch_requests(): void
    {
        $campManager = $this->makeUser(Role::BRANCH_MANAGER, $this->camp);
        $bureijEmployee = $this->makeUser(Role::EMPLOYEE, $this->bureij);
        $leave = $this->sickLeave($bureijEmployee);
        $request = $this->overtime($bureijEmployee);

        Sanctum::actingAs($campManager);
        $items = collect($this->getJson('/api/approvals')->assertOk()->json('items'));
        $this->assertNull($items->first(fn ($i) => $i['type'] === 'leave' && $i['id'] === $leave));
        $this->assertNull($items->first(fn ($i) => $i['type'] === 'request' && $i['id'] === $request));
        $this->postJson("/api/approvals/request/$request", ['decision' => 'approve'])->assertForbidden();
        $this->postJson("/api/approvals/leave/$leave", ['decision' => 'approve'])->assertForbidden();
        $this->assertDatabaseHas('employee_requests', ['id' => $request, 'status' => 'pending']);
        $this->assertDatabaseHas('leave_requests', ['id' => $leave, 'status' => 'pending']);

        // Their own branch manager does see and decide it.
        $this->actAs(Role::BRANCH_MANAGER, $this->bureij);
        $this->assertNotNull(collect($this->getJson('/api/approvals')->json('items'))->first(fn ($i) => $i['type'] === 'request' && $i['id'] === $request));
        $this->postJson("/api/approvals/request/$request", ['decision' => 'approve'])->assertOk();
    }

    public function test_leave_balances_and_offboarding_stay_inside_the_branch(): void
    {
        $bureijEmployee = $this->makeUser(Role::EMPLOYEE, $this->bureij);
        $this->actAs(Role::BRANCH_MANAGER, $this->camp);
        $this->getJson("/api/leave-balances?user_id={$bureijEmployee->id}")->assertForbidden();
        $this->putJson("/api/employees/{$bureijEmployee->id}/leave-balances", ['year' => 2026, 'balances' => []])->assertForbidden();
        $this->postJson("/api/employees/{$bureijEmployee->id}/offboarding", ['last_day' => '2026-11-30', 'reason' => 'resignation'])->assertForbidden();
        $this->assertTrue(User::find($bureijEmployee->id)->is_active);
    }

    public function test_monthly_matrix_with_two_branches(): void
    {
        $this->makeUser(Role::EMPLOYEE, $this->camp, ['name' => 'موظف المخيم']);
        $this->makeUser(Role::EMPLOYEE, $this->bureij, ['name' => 'موظف البريج']);
        $gone = $this->makeUser(Role::EMPLOYEE, $this->bureij, ['name' => 'منتهي الخدمة']);
        $gone->employee->update(['status' => 'terminated']);

        $this->actAs(Role::HR);
        $names = fn ($res) => collect($res->json('rows'))->pluck('user.name')->sort()->values()->all();
        $all = $this->getJson('/api/attendance/matrix?month=2026-11')->assertOk();
        $this->assertContains('موظف المخيم', $names($all));
        $this->assertContains('موظف البريج', $names($all));
        $this->assertNotContains('منتهي الخدمة', $names($all));
        $this->assertSame(['موظف البريج'], $names($this->getJson('/api/attendance/matrix?month=2026-11&branch_id='.$this->bureij->id)->assertOk()));
        $this->getJson('/api/attendance/matrix?month=2026-13')->assertUnprocessable();

        $this->actAs(Role::BRANCH_MANAGER, $this->bureij);
        $mine = $names($this->getJson('/api/attendance/matrix?month=2026-11')->assertOk());
        $this->assertContains('موظف البريج', $mine);
        $this->assertNotContains('موظف المخيم', $mine);
        $this->getJson('/api/attendance/matrix?month=2026-11&branch_id='.$this->camp->id)->assertForbidden();
        // A filter by someone else's name does not reach the other branch either.
        $this->assertSame([], $names($this->getJson('/api/attendance/matrix?month=2026-11&q=المخيم')->assertOk()));
    }

    // ---------------- Forbidden roles ----------------

    public function test_an_employee_cannot_reach_head_office_actions(): void
    {
        $other = $this->makeUser(Role::EMPLOYEE, $this->camp);
        $leave = $this->sickLeave($other);
        $request = $this->overtime($other);
        $this->actAs(Role::EMPLOYEE, $this->camp);
        $this->getJson('/api/approvals')->assertOk()->assertJsonCount(0, 'items');
        $this->postJson("/api/approvals/leave/$leave", ['decision' => 'approve'])->assertForbidden();
        $this->postJson("/api/approvals/request/$request", ['decision' => 'approve'])->assertForbidden();
        $this->getJson('/api/settings/attendance-policy')->assertForbidden();
        $this->putJson('/api/settings/attendance-policy', [])->assertForbidden();
        $this->getJson('/api/org-chart')->assertForbidden();
        $this->getJson("/api/employees/{$other->id}/offboarding")->assertForbidden();
        $role = Role::where('key', Role::EMPLOYEE)->first();
        $this->putJson("/api/permissions/roles/{$role->id}/payroll.view", ['scope' => 'all'])->assertForbidden();
        $this->putJson("/api/permissions/users/{$other->id}/payroll.view", ['effect' => 'allow', 'scope' => 'all'])->assertForbidden();
        $this->postJson('/api/approvals/unknown/1', ['decision' => 'approve'])->assertNotFound();
    }

    public function test_finance_and_hr_cannot_flip_permissions(): void
    {
        $role = Role::where('key', Role::EMPLOYEE)->first();
        $person = $this->makeUser(Role::EMPLOYEE, $this->camp);
        foreach (['finance'] /* management and HR may */ as $key) {
            if (! Role::where('key', $key)->exists()) {
                continue;
            }
            $this->actAs($key);
            $this->putJson("/api/permissions/roles/{$role->id}/payroll.view", ['scope' => 'all'])->assertForbidden();
            $this->putJson("/api/permissions/users/{$person->id}/payroll.view", ['effect' => 'allow', 'scope' => 'all'])->assertForbidden();
        }
        $this->assertDatabaseMissing('user_permissions', ['user_id' => $person->id]);
    }

    public function test_permission_toggle_guards(): void
    {
        $admin = $this->actAs(Role::SUPER_ADMIN);
        $other = $this->makeUser(Role::SUPER_ADMIN);
        $this->putJson("/api/permissions/users/{$admin->id}/tasks.view", ['effect' => 'deny'])->assertForbidden();
        $this->putJson("/api/permissions/users/{$other->id}/tasks.view", ['effect' => 'deny'])->assertForbidden();
        $person = $this->makeUser(Role::EMPLOYEE, $this->camp);
        $this->putJson("/api/permissions/users/{$person->id}/tasks.view", ['effect' => 'maybe'])->assertUnprocessable();
        $this->putJson("/api/permissions/users/{$person->id}/tasks.view", [])->assertUnprocessable();
        $this->putJson("/api/permissions/users/{$person->id}/tasks.view", ['effect' => 'allow', 'scope' => 'planet'])->assertUnprocessable();
        $this->putJson("/api/permissions/users/{$person->id}/Tasks.View", ['effect' => 'allow'])->assertNotFound();
        // Without a scope an allow is limited to the branch.
        $this->putJson("/api/permissions/users/{$person->id}/tasks.view", ['effect' => 'allow'])->assertOk()->assertJsonPath('overrides.0.scope', 'branch');
        // Toggling one permission keeps the others.
        $this->putJson("/api/permissions/users/{$person->id}/seals.view", ['effect' => 'allow', 'scope' => 'own'])->assertOk()->assertJsonCount(2, 'overrides');
        $this->putJson("/api/permissions/users/{$person->id}/tasks.view", ['effect' => 'deny'])->assertOk()->assertJsonCount(2, 'overrides');
        $this->assertDatabaseHas('audit_logs', ['action' => 'permissions.user']);
    }

    // ---------------- Cancelling ----------------

    public function test_cancel_only_your_own_pending_request(): void
    {
        $owner = $this->makeUser(Role::EMPLOYEE, $this->camp);
        $stranger = $this->makeUser(Role::EMPLOYEE, $this->bureij);
        $request = $this->overtime($owner);
        $other = $this->overtime($owner, '2026-11-18');
        $leave = $this->sickLeave($owner);

        // Someone else — even their manager or HR — cannot cancel it; the record looks absent.
        foreach ([$stranger, $this->makeUser(Role::BRANCH_MANAGER, $this->camp), $this->makeUser(Role::HR)] as $who) {
            Sanctum::actingAs($who);
            $this->postJson("/api/requests/$request/cancel")->assertNotFound();
            $this->postJson("/api/leaves/$leave/cancel")->assertNotFound();
        }
        $this->postJson('/api/requests/999999/cancel')->assertNotFound();
        $this->assertDatabaseHas('employee_requests', ['id' => $request, 'status' => 'pending']);

        // Once decided it cannot be cancelled.
        $this->actAs(Role::HR);
        $this->postJson("/api/approvals/request/$request", ['decision' => 'reject', 'note' => 'لا'])->assertOk();
        $this->postJson("/api/approvals/leave/$leave", ['decision' => 'approve'])->assertOk();
        Sanctum::actingAs($owner);
        $this->postJson("/api/requests/$request/cancel")->assertStatus(422);
        $this->postJson("/api/leaves/$leave/cancel")->assertStatus(422);
        $this->assertDatabaseHas('employee_requests', ['id' => $request, 'status' => 'rejected']);
        $this->assertDatabaseHas('leave_requests', ['id' => $leave, 'status' => 'approved']);

        // A cancelled one cannot be decided afterwards.
        $this->postJson("/api/requests/$other/cancel")->assertOk()->assertJsonPath('request.status', 'cancelled');
        $this->actAs(Role::HR);
        $this->postJson("/api/approvals/request/$other", ['decision' => 'approve'])->assertForbidden();
        $this->assertDatabaseHas('employee_requests', ['id' => $other, 'status' => 'cancelled']);
    }

    public function test_nobody_decides_their_own_request(): void
    {
        $hr = $this->makeUser(Role::HR, $this->camp);
        $request = $this->overtime($hr);
        $this->assertNull(collect($this->getJson('/api/approvals')->json('items'))->first(fn ($i) => $i['type'] === 'request' && $i['id'] === $request));
        $this->postJson("/api/approvals/request/$request", ['decision' => 'approve'])->assertForbidden();
        $manager = $this->makeUser(Role::BRANCH_MANAGER, $this->camp);
        $mine = $this->overtime($manager);
        $this->postJson("/api/approvals/request/$mine", ['decision' => 'approve'])->assertForbidden();
    }

    // ---------------- Salary does not leak ----------------

    public function test_salary_does_not_leak_to_other_people(): void
    {
        $rich = $this->makeUser(Role::EMPLOYEE, $this->camp, ['name' => 'صاحب الراتب']);
        $rich->employee->update(['salary_type' => 'monthly', 'salary_amount' => 98765]);
        $far = $this->makeUser(Role::EMPLOYEE, $this->bureij, ['name' => 'موظف بعيد']);
        $far->employee->update(['salary_type' => 'monthly', 'salary_amount' => 87654]);
        $this->actAs(Role::HR);
        $batch = $this->postJson('/api/payroll/batches', ['month' => '2026-10', 'percent' => 100, 'branch_id' => $this->camp->id])->assertSuccessful()->json('batch.id');
        $item = DB::table('payroll_items')->where('batch_id', $batch)->where('user_id', $rich->id)->value('id');
        $this->actAs(Role::MANAGEMENT);
        $this->postJson("/api/payroll/batches/$batch/approve")->assertOk();

        $leaks = fn (string $json) => str_contains($json, '98765') || str_contains($json, '87654');

        // A colleague in the same branch.
        $peer = $this->actAs(Role::EMPLOYEE, $this->camp);
        foreach (['/api/me/home', '/api/payroll/mine', '/api/search?q=صاحب', '/api/notifications', '/api/approvals', '/api/me/documents', '/api/leave-balances'] as $url) {
            $res = $this->getJson($url);
            $this->assertFalse($leaks($res->getContent()), "salary leaked to a colleague through $url");
        }
        $this->getJson("/api/employees/{$rich->id}")->assertForbidden();
        $this->postJson("/api/payroll/mine/$item/acknowledge")->assertNotFound();
        $this->postJson("/api/payroll/mine/$item/objection", ['note' => 'ليس لي'])->assertNotFound();
        $this->assertSame([], collect($this->getJson('/api/payroll/mine')->json('items'))->pluck('id')->all());

        // A manager of another branch sees nothing of this branch's pay.
        $this->actAs(Role::BRANCH_MANAGER, $this->bureij);
        foreach (['/api/search?q=صاحب', '/api/org-chart', '/api/approvals', '/api/notifications', "/api/payroll/batches/$batch"] as $url) {
            $res = $this->getJson($url);
            $this->assertFalse(str_contains($res->getContent(), '98765'), "salary leaked to another branch through $url");
        }
        $this->getJson("/api/employees/{$rich->id}")->assertForbidden();

        // The owner sees their own slip only.
        Sanctum::actingAs($rich);
        $own = $this->getJson('/api/payroll/mine')->assertOk();
        $this->assertSame([$item], collect($own->json('items'))->pluck('id')->all());
        $this->assertFalse(str_contains($own->getContent(), '87654'));
    }

    // ---------------- Who gets a notification ----------------

    public function test_who_gets_a_notification_and_who_does_not(): void
    {
        $campManager = $this->makeUser(Role::BRANCH_MANAGER, $this->camp);
        $bureijManager = $this->makeUser(Role::BRANCH_MANAGER, $this->bureij);
        $colleague = $this->makeUser(Role::EMPLOYEE, $this->camp);
        $hr = $this->makeUser(Role::HR);
        $management = $this->makeUser(Role::MANAGEMENT);
        $admin = $this->makeUser(Role::SUPER_ADMIN);
        $finance = Role::where('key', 'finance')->exists() ? $this->makeUser('finance') : null;
        $owner = $this->makeUser(Role::EMPLOYEE, $this->camp);

        // A new request: the branch manager of that branch, and the HR desk (HR and the super admin) who run requests company-wide.
        $this->overtime($owner);
        $this->assertSame(1, $this->notices($campManager, 'request.created'));
        $this->assertSame(1, $this->notices($hr, 'request.created'));
        $this->assertSame(1, $this->notices($admin, 'request.created'));
        foreach ([$bureijManager, $colleague, $management, $owner] as $u) {
            $this->assertSame(0, $this->notices($u), "user {$u->username} should not be told of a normal event");
        }
        if ($finance) {
            $this->assertSame(0, $this->notices($finance));
        }

        // An important event: the branch manager and head office; not the other branch, not colleagues, not the actor.
        Sanctum::actingAs($hr);
        $this->postJson("/api/employees/{$owner->id}/status", ['status' => 'suspended', 'reason' => 'تحقيق'])->assertOk();
        $this->assertSame(1, $this->notices($campManager, 'employee.status'));
        $this->assertSame(1, $this->notices($management, 'employee.status'));
        $this->assertSame(1, $this->notices($admin, 'employee.status'));
        $this->assertSame(0, $this->notices($hr, 'employee.status'));
        $this->assertSame(0, $this->notices($bureijManager));
        $this->assertSame(0, $this->notices($colleague));
        if ($finance) {
            $this->assertSame(0, $this->notices($finance));
        }

        // Another person's notification can be neither read nor counted.
        Sanctum::actingAs($bureijManager);
        $this->getJson('/api/notifications/count')->assertOk()->assertJsonPath('unread', 0);
        $this->assertSame(0, $this->getJson('/api/notifications')->assertOk()->json('meta.total'));
        $id = DB::table('notifications')->where('user_id', $campManager->id)->value('id');
        $this->postJson("/api/notifications/$id/read")->assertNotFound();
        $this->postJson('/api/notifications/read-all')->assertOk();
        $this->assertSame(0, DB::table('notifications')->where('user_id', $campManager->id)->whereNotNull('read_at')->count());
    }

    public function test_inactive_people_get_no_notifications(): void
    {
        $manager = $this->makeUser(Role::BRANCH_MANAGER, $this->camp);
        $this->camp->update(['manager_user_id' => $manager->id]);
        $oldHr = $this->makeUser(Role::HR);
        $oldHr->forceFill(['is_active' => false])->save();
        $hr = $this->makeUser(Role::HR);

        // The branch manager leaves; the branch still names them as its manager.
        Sanctum::actingAs($hr);
        $this->postJson("/api/employees/{$manager->id}/offboarding", ['last_day' => '2026-11-20', 'reason' => 'resignation', 'note' => 'سفر'])->assertOk();
        DB::table('notifications')->delete();

        $owner = $this->makeUser(Role::EMPLOYEE, $this->camp);
        $this->overtime($owner);
        Sanctum::actingAs($hr);
        $this->postJson("/api/employees/{$owner->id}/status", ['status' => 'suspended', 'reason' => 'تحقيق'])->assertOk();
        $this->assertSame(0, $this->notices($oldHr), 'an inactive HR account got a notification');
        $this->assertSame(0, $this->notices($manager), 'a manager whose service ended still gets the branch notifications');
    }

    // ---------------- End of service ----------------

    public function test_end_of_service_edges(): void
    {
        $hr = $this->actAs(Role::HR);
        $this->postJson("/api/employees/{$hr->id}/offboarding", ['last_day' => '2026-11-30', 'reason' => 'resignation'])->assertForbidden();
        $admin = $this->makeUser(Role::SUPER_ADMIN);
        $this->actAs(Role::MANAGEMENT);
        $this->postJson("/api/employees/{$admin->id}/offboarding", ['last_day' => '2026-11-30', 'reason' => 'resignation'])->assertForbidden();
        $this->assertTrue(User::find($admin->id)->is_active);
        $this->actAs(Role::HR);

        $employee = $this->makeUser(Role::EMPLOYEE, $this->camp);
        $employee->employee->update(['hire_date' => '2026-06-01']);
        $this->postJson("/api/employees/{$employee->id}/offboarding", ['last_day' => '2026-05-31', 'reason' => 'resignation'])->assertStatus(422);
        $this->postJson("/api/employees/{$employee->id}/offboarding", ['last_day' => '30-11-2026', 'reason' => 'resignation'])->assertUnprocessable();
        $this->assertTrue(User::find($employee->id)->is_active);

        // Ended: the token stops working and the login is refused.
        $token = $employee->createToken('هاتف')->plainTextToken;
        $this->postJson("/api/employees/{$employee->id}/offboarding", ['last_day' => '2026-11-30', 'reason' => 'resignation', 'note' => 'سفر'])->assertOk();
        $this->assertSame(0, DB::table('personal_access_tokens')->where('tokenable_id', $employee->id)->count());
        $this->app['auth']->forgetGuards();
        $this->withHeader('Authorization', "Bearer $token")->getJson('/api/me/home')->assertUnauthorized();
    }

    public function test_end_of_service_without_a_note(): void
    {
        $employee = $this->makeUser(Role::EMPLOYEE, $this->camp);
        $this->actAs(Role::HR);
        // The note is optional in the form; leaving it out must not break the request.
        $this->postJson("/api/employees/{$employee->id}/offboarding", ['last_day' => '2026-11-30', 'reason' => 'resignation'])->assertOk();
        $this->assertFalse(User::find($employee->id)->is_active);
    }
}
