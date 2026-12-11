<?php

namespace Tests\Feature;

use App\Models\Role;
use App\Models\User;
use Tests\TestCase;

class UserImportTest extends TestCase
{
    public function test_import_checks_first_then_creates_accounts_per_branch(): void
    {
        $camp = $this->makeBranch('مخيم 2');
        $gaza = $this->makeBranch('غزة');
        $this->makeUser(Role::EMPLOYEE, $gaza, ['name' => 'سامي علي حسن']);
        $rows = [
            ['name' => 'محمد أحمد سالم', 'branch' => 'مخيم ٢', 'job_title' => 'محصل'],
            ['name' => 'خالد يوسف', 'branch' => 'فرع غزة', 'status' => 'متدرب'],
            ['name' => 'سامي علي حسن', 'branch' => 'غزة'],
            ['name' => 'س', 'branch' => 'غزة'],
            ['name' => 'رامي محمود', 'branch' => 'رفح'],
        ];

        $this->actAs(Role::HR);
        $dry = $this->postJson('/api/users/import', ['dry_run' => true, 'rows' => $rows])->assertOk();
        $this->assertSame(['total' => 5, 'new' => 2, 'exists' => 1, 'errors' => 2], $dry->json('summary'));
        $this->assertNull($dry->json('rows.0.code'));
        $this->assertSame(0, User::where('name', 'خالد يوسف')->count());

        $done = $this->postJson('/api/users/import', ['dry_run' => false, 'rows' => $rows])->assertOk();
        $this->assertSame('created', $done->json('rows.1.status'));
        $this->assertMatchesRegularExpression('/^\d{6}$/', $done->json('rows.1.code'));
        $this->assertSame('gaza', explode('.', $done->json('rows.1.username'))[0]);
        $made = User::where('username', $done->json('rows.1.username'))->with('employee')->first();
        $this->assertSame($gaza->id, $made->branch_id);
        $this->assertSame('trainee', $made->employee->status);
        $this->assertTrue((bool) $made->must_change_password);
        $this->postJson('/api/auth/login', ['username' => $made->username, 'password' => $done->json('rows.1.code')])->assertOk();

        // Running the same file again makes nothing new.
        $this->actAs(Role::HR);
        $this->assertSame(0, $this->postJson('/api/users/import', ['dry_run' => true, 'rows' => $rows])->json('summary.new'));

        $this->actAs(Role::BRANCH_MANAGER, $camp);
        $this->postJson('/api/users/import', ['dry_run' => true, 'rows' => $rows])->assertForbidden();
    }
}
