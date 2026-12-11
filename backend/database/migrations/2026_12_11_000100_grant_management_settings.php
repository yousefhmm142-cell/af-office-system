<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * Management reaches the settings page: the attendance policy and public holidays. New installs get
 * this from config/access.php through AccessSeeder; this grants it once on installs that already exist
 * (the seeder never adds defaults to an existing role, so changes made on the permissions screen stay).
 */
return new class extends Migration
{
    public function up(): void
    {
        $role = DB::table('roles')->where('key', 'management')->value('id');
        if (! $role) {
            return;
        }
        foreach (['attendance.policy', 'holidays.manage'] as $key) {
            $perm = DB::table('permissions')->where('key', $key)->value('id');
            if ($perm) {
                DB::table('role_permissions')->insertOrIgnore(['role_id' => $role, 'permission_id' => $perm, 'scope' => 'all', 'created_at' => now(), 'updated_at' => now()]);
            }
        }
    }

    public function down(): void {}
};
