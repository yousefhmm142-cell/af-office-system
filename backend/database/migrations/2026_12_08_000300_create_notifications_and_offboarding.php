<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('notifications', function (Blueprint $t) {
            $t->id();
            $t->foreignId('user_id')->constrained()->cascadeOnDelete();
            $t->foreignId('branch_id')->nullable()->constrained()->nullOnDelete();
            $t->string('kind', 40);
            $t->string('title', 200);
            $t->string('body', 500)->nullable();
            $t->string('link', 200)->nullable();
            $t->string('level', 10)->default('normal'); // normal, important
            $t->string('dedupe', 120)->nullable();       // one notice per event (late report of a day, overdue task…)
            $t->timestamp('read_at')->nullable();
            $t->timestamp('created_at')->useCurrent();
            $t->index(['user_id', 'read_at']);
            $t->index(['user_id', 'id']);
            $t->index('dedupe');
        });
        Schema::table('employees', function (Blueprint $t) {
            $t->date('last_day')->nullable();
            $t->string('exit_reason', 20)->nullable(); // resignation, termination, contract_end, other
        });
    }

    public function down(): void
    {
        Schema::table('employees', fn (Blueprint $t) => $t->dropColumn(['last_day', 'exit_reason']));
        Schema::dropIfExists('notifications');
    }
};
