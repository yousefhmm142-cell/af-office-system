<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('leave_types', function (Blueprint $t) {
            $t->id();
            $t->string('code', 20)->nullable()->unique(); // annual, sick, emergency, unpaid: links the old request kinds
            $t->string('name', 60);
            $t->unsignedSmallInteger('annual_days')->default(0);
            $t->boolean('paid')->default(true);
            $t->boolean('deducts_balance')->default(true);
            $t->boolean('active')->default(true);
            $t->unsignedSmallInteger('sort')->default(0);
            $t->timestamps();
        });
        $now = now();
        DB::table('leave_types')->insert([
            ['code' => 'annual', 'name' => 'سنوية', 'annual_days' => 14, 'paid' => true, 'deducts_balance' => true, 'active' => true, 'sort' => 10, 'created_at' => $now, 'updated_at' => $now],
            ['code' => 'sick', 'name' => 'مرضية', 'annual_days' => 14, 'paid' => true, 'deducts_balance' => false, 'active' => true, 'sort' => 20, 'created_at' => $now, 'updated_at' => $now],
            ['code' => 'emergency', 'name' => 'طارئة', 'annual_days' => 3, 'paid' => true, 'deducts_balance' => true, 'active' => true, 'sort' => 30, 'created_at' => $now, 'updated_at' => $now],
            ['code' => 'unpaid', 'name' => 'بدون راتب', 'annual_days' => 0, 'paid' => false, 'deducts_balance' => false, 'active' => true, 'sort' => 40, 'created_at' => $now, 'updated_at' => $now],
        ]);

        Schema::create('leave_balances', function (Blueprint $t) {
            $t->id();
            $t->foreignId('user_id')->constrained()->cascadeOnDelete();
            $t->foreignId('leave_type_id')->constrained()->cascadeOnDelete();
            $t->unsignedSmallInteger('year');
            $t->unsignedSmallInteger('entitled');
            $t->unsignedSmallInteger('carried')->default(0);
            $t->timestamps();
            $t->unique(['user_id', 'leave_type_id', 'year']);
        });
        // The old annual allowances become balances of the annual type. The old table stays, unused, for safety.
        $annual = DB::table('leave_types')->where('code', 'annual')->value('id');
        foreach (DB::table('annual_leave_allowances')->get() as $row) {
            DB::table('leave_balances')->insertOrIgnore(['user_id' => $row->user_id, 'leave_type_id' => $annual, 'year' => $row->year,
                'entitled' => $row->days, 'carried' => 0, 'created_at' => $now, 'updated_at' => $now]);
        }

        Schema::table('leave_requests', fn (Blueprint $t) => $t->foreignId('leave_type_id')->nullable()->after('kind')->constrained()->nullOnDelete());
        foreach (['annual', 'sick'] as $code) {
            DB::table('leave_requests')->where('kind', $code)->update(['leave_type_id' => DB::table('leave_types')->where('code', $code)->value('id')]);
        }

        Schema::create('employee_requests', function (Blueprint $t) {
            $t->id();
            $t->foreignId('user_id')->constrained()->cascadeOnDelete();
            $t->foreignId('branch_id')->nullable()->constrained()->nullOnDelete();
            $t->string('kind', 24); // overtime, attendance_fix, salary_certificate, employment_letter
            $t->json('payload');
            $t->string('status', 12)->default('pending'); // pending, approved, rejected, cancelled
            $t->foreignId('decided_by')->nullable()->constrained('users')->nullOnDelete();
            $t->timestamp('decided_at')->nullable();
            $t->string('note', 500)->nullable();
            $t->timestamps();
            $t->index(['status', 'branch_id']);
            $t->index(['user_id', 'id']);
        });

        Schema::table('payroll_items', function (Blueprint $t) {
            $t->timestamp('acknowledged_at')->nullable();
            $t->string('objection', 500)->nullable();
            $t->timestamp('objection_at')->nullable();
            $t->string('objection_status', 10)->nullable(); // open, resolved
            $t->string('objection_reply', 500)->nullable();
            $t->foreignId('objection_resolved_by')->nullable()->constrained('users')->nullOnDelete();
            $t->timestamp('objection_resolved_at')->nullable();
            $t->index('objection_status');
        });

        Schema::table('employees', fn (Blueprint $t) => $t->string('email', 120)->nullable()->after('phone'));
    }

    public function down(): void
    {
        Schema::table('employees', fn (Blueprint $t) => $t->dropColumn('email'));
        Schema::table('payroll_items', function (Blueprint $t) {
            $t->dropConstrainedForeignId('objection_resolved_by');
            $t->dropIndex(['objection_status']);
            $t->dropColumn(['acknowledged_at', 'objection', 'objection_at', 'objection_status', 'objection_reply', 'objection_resolved_at']);
        });
        Schema::dropIfExists('employee_requests');
        Schema::table('leave_requests', fn (Blueprint $t) => $t->dropConstrainedForeignId('leave_type_id'));
        Schema::dropIfExists('leave_balances');
        Schema::dropIfExists('leave_types');
    }
};
