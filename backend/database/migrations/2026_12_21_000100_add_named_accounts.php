<?php

use App\Models\Branch;
use App\Models\Role;
use App\Models\User;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * The owner's named accounts (first code 123456, to be changed after the first sign-in),
 * and the system role shown by its English name «Super Admin».
 */
return new class extends Migration
{
    public function up(): void
    {
        DB::table('roles')->where('key', Role::SUPER_ADMIN)->update(['name' => 'Super Admin']);

        // The general manager sees every setting, the permissions screen included.
        $management = DB::table('roles')->where('key', Role::MANAGEMENT)->value('id');
        $perm = DB::table('permissions')->where('key', 'permissions.manage')->value('id');
        if ($management && $perm) {
            DB::table('role_permissions')->insertOrIgnore(['role_id' => $management, 'permission_id' => $perm, 'scope' => 'all', 'created_at' => now(), 'updated_at' => now()]);
        }

        $role = fn (string $key) => DB::table('roles')->where('key', $key)->value('id');
        if (! $role(Role::EMPLOYEE)) return; // a fresh install gets its roles from the seeder first

        $branch = Branch::query()->orderBy('id')->value('id');
        $accounts = [
            ['يوسف حمدان', 'yousef.hamdan', Role::EMPLOYEE, $branch, 'موظف'],
            ['بلال أبو شاويش', 'bilal.admin', Role::SUPER_ADMIN, null, 'Super Admin'],
            ['بلال أبو شاويش', 'bilal.hr', Role::HR, null, 'شؤون الموظفين'],
            ['آية شاهين', 'aya.shaheen', Role::MANAGEMENT, null, 'المدير العام'],
        ];
        foreach ($accounts as [$name, $username, $key, $branchId, $title]) {
            if (User::withTrashed()->where('username', $username)->exists()) continue;
            $user = User::create([
                'name' => $name, 'username' => $username, 'password' => '123456', 'role_id' => $role($key),
                'branch_id' => $branchId, 'is_active' => true, 'must_change_password' => false,
            ]);
            $user->employee?->update(['job_title' => $title]);
        }
    }

    public function down(): void
    {
        // Accounts are kept: they may already hold attendance and messages.
    }
};
