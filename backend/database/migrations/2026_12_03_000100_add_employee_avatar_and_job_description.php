<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Each column is added only when missing: a database that once ran an earlier
     * (since reverted) profile migration already has avatar_path.
     */
    public function up(): void
    {
        $avatar = ! Schema::hasColumn('employees', 'avatar_path');
        $description = ! Schema::hasColumn('employees', 'job_description');
        if (! $avatar && ! $description) {
            return;
        }
        Schema::table('employees', function (Blueprint $table) use ($avatar, $description) {
            if ($avatar) {
                $table->string('avatar_path')->nullable();
            }
            if ($description) {
                $table->text('job_description')->nullable();
            }
        });
    }

    public function down(): void
    {
        $drop = array_values(array_filter(['avatar_path', 'job_description'], fn ($c) => Schema::hasColumn('employees', $c)));
        if ($drop) {
            Schema::table('employees', fn (Blueprint $table) => $table->dropColumn($drop));
        }
    }
};
