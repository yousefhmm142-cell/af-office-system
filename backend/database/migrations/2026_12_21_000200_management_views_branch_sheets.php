<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/** The general manager reads every branch's generation reports and distribution sheets (zones, connect and cut times). */
return new class extends Migration
{
    public function up(): void
    {
        $role = DB::table('roles')->where('key', 'management')->value('id');
        if (! $role) return;
        foreach (['generation.view', 'distribution.view'] as $key) {
            $perm = DB::table('permissions')->where('key', $key)->value('id');
            if ($perm) DB::table('role_permissions')->insertOrIgnore(['role_id' => $role, 'permission_id' => $perm, 'scope' => 'all', 'created_at' => now(), 'updated_at' => now()]);
        }
    }

    public function down(): void {}
};
