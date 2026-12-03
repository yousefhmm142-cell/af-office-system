<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::table('employees', function (Blueprint $table) {
            $table->string('avatar_path')->nullable();
            $table->text('job_duties')->nullable();
            $table->text('personal_responsibilities')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('employees', fn (Blueprint $table) => $table->dropColumn(['avatar_path', 'job_duties', 'personal_responsibilities']));
    }
};
