<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Company-wide settings kept as one JSON value per key (the attendance policy first).
        Schema::create('app_settings', function (Blueprint $table) {
            $table->string('key', 60)->primary();
            $table->json('value');
            $table->foreignId('updated_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
        });
        // A schedule without its own grace or overtime threshold follows the attendance policy.
        Schema::table('work_schedules', function (Blueprint $table) {
            $table->unsignedSmallInteger('grace_minutes')->nullable()->default(null)->change();
            $table->unsignedSmallInteger('overtime_min_minutes')->nullable()->default(null)->change();
        });
    }

    public function down(): void
    {
        \Illuminate\Support\Facades\DB::table('work_schedules')->whereNull('grace_minutes')->update(['grace_minutes' => 10]);
        \Illuminate\Support\Facades\DB::table('work_schedules')->whereNull('overtime_min_minutes')->update(['overtime_min_minutes' => 15]);
        Schema::table('work_schedules', function (Blueprint $table) {
            $table->unsignedSmallInteger('grace_minutes')->nullable(false)->default(10)->change();
            $table->unsignedSmallInteger('overtime_min_minutes')->nullable(false)->default(15)->change();
        });
        Schema::dropIfExists('app_settings');
    }
};
