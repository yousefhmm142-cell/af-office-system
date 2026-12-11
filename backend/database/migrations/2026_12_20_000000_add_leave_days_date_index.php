<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * The attendance board, the command centre and the home page ask "who is on leave on this day"
 * many times per page; the table's key starts with the request, so a day alone was a full scan.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('leave_days', function (Blueprint $table) {
            $table->index('date');
        });
    }

    public function down(): void
    {
        Schema::table('leave_days', function (Blueprint $table) {
            $table->dropIndex(['date']);
        });
    }
};
