<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * A pay batch may carry parts of several months (e.g. the rest of November with part of December),
 * split each person's pay between payment methods, and hold per-person changes made for this batch.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('payroll_batches', function (Blueprint $t) {
            $t->json('extra_parts')->nullable()->after('is_final');   // [{month, percent, is_final}]
            $t->json('payment_split')->nullable()->after('extra_parts'); // [{method, percent|amount}]
            $t->json('overrides')->nullable()->after('payment_split');   // {user_id: {split: [...], daily: {days, rate}}}
        });
    }

    public function down(): void
    {
        Schema::table('payroll_batches', fn (Blueprint $t) => $t->dropColumn(['extra_parts', 'payment_split', 'overrides']));
    }
};
