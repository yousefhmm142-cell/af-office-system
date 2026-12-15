<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * HR holds every permission like the super admin (same top level), and departments are split into
 * the head office's administrative ones and the field/operational ones.
 */
return new class extends Migration
{
    public const ADMIN = ['قسم التدقيق', 'دائرة العلاقات العامة', 'المالية', 'شؤون الموظفين'];

    public function up(): void
    {
        DB::table('roles')->where('key', 'hr')->update(['level' => 100]);

        if (! Schema::hasColumn('departments', 'kind')) {
            Schema::table('departments', fn (Blueprint $t) => $t->string('kind', 10)->default('field')->after('name'));
        }
        DB::table('departments')->where('name', 'الإدارة')->update(['kind' => 'admin']);
        foreach (self::ADMIN as $i => $name) {
            $id = DB::table('departments')->where('name', $name)->value('id');
            if ($id) {
                DB::table('departments')->where('id', $id)->update(['kind' => 'admin', 'deleted_at' => null]);
            } else {
                DB::table('departments')->insert(['name' => $name, 'kind' => 'admin', 'sort_order' => 50 + $i, 'is_active' => true, 'created_at' => now(), 'updated_at' => now()]);
            }
        }
        // Head-office staff move into their own department.
        foreach (['hr' => 'شؤون الموظفين', 'finance' => 'المالية'] as $role => $dept) {
            $deptId = DB::table('departments')->where('name', $dept)->value('id');
            $users = DB::table('users')->join('roles', 'roles.id', '=', 'users.role_id')->where('roles.key', $role)->pluck('users.id');
            DB::table('employees')->whereIn('user_id', $users)->update(['department_id' => $deptId]);
        }
    }

    public function down(): void
    {
        DB::table('roles')->where('key', 'hr')->update(['level' => 60]);
        if (Schema::hasColumn('departments', 'kind')) {
            Schema::table('departments', fn (Blueprint $t) => $t->dropColumn('kind'));
        }
    }
};
