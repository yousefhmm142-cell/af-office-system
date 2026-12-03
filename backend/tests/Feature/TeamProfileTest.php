<?php

namespace Tests\Feature;

use App\Models\Role;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class TeamProfileTest extends TestCase
{
    public function test_sender_comes_with_the_role_in_brackets(): void
    {
        $branch = $this->makeBranch('أ');
        $manager = $this->makeUser(Role::BRANCH_MANAGER, $branch, ['name' => 'سامي']);
        $hr = $this->makeUser(Role::HR, null, ['name' => 'ليلى']);
        Sanctum::actingAs($manager);
        $id = $this->postJson('/api/messages', ['to' => [$hr->id], 'subject' => 'س', 'body' => 'ن'])->assertCreated()->json('message.id');
        Sanctum::actingAs($hr);
        $this->getJson('/api/messages')->assertJsonPath('messages.0.sender.label', 'سامي (مدير الفرع)');
        $this->getJson('/api/messages/'.$id)->assertJsonPath('thread.0.sender.label', 'سامي (مدير الفرع)');
    }

    public function test_avatar_upload_is_private_and_replaceable(): void
    {
        Storage::fake('local');
        $branch = $this->makeBranch('أ');
        $emp = $this->actAs(Role::EMPLOYEE, $branch, ['needs_profile_completion' => false]);
        $other = $this->makeUser(Role::EMPLOYEE, $branch);
        $this->postJson("/api/employees/{$emp->id}/avatar", ['avatar' => UploadedFile::fake()->image('a.jpg')])->assertOk()->assertJsonPath('has_avatar', true);
        $this->get("/api/employees/{$emp->id}/avatar")->assertOk();
        $this->postJson("/api/employees/{$emp->id}/avatar", ['avatar' => UploadedFile::fake()->create('x.pdf', 10, 'application/pdf')])->assertStatus(422);
        $this->postJson("/api/employees/{$other->id}/avatar", ['avatar' => UploadedFile::fake()->image('a.jpg')])->assertForbidden();
        $this->deleteJson("/api/employees/{$emp->id}/avatar")->assertOk()->assertJsonPath('has_avatar', false);
    }

    public function test_file_carries_job_profile_and_task_log(): void
    {
        $branch = $this->makeBranch('أ');
        $emp = $this->actAs(Role::EMPLOYEE, $branch, ['needs_profile_completion' => false]);
        $type = DB::table('task_types')->insertGetId(['name' => 'صيانة', 'default_minutes' => 30, 'created_at' => now(), 'updated_at' => now()]);
        $task = DB::table('tasks')->insertGetId(['uuid' => (string) \Str::uuid(), 'branch_id' => $branch->id, 'number' => 1, 'task_type_id' => $type, 'status' => 'done',
            'started_at' => now()->subMinutes(20), 'completed_at' => now(), 'link_token' => \Str::random(30), 'created_at' => now(), 'updated_at' => now()]);
        DB::table('task_assignees')->insert(['task_id' => $task, 'user_id' => $emp->id, 'created_at' => now(), 'updated_at' => now()]);
        $res = $this->getJson("/api/employees/{$emp->id}")->assertOk();
        $res->assertJsonPath('tasks.done', 1)->assertJsonPath('tasks.recent.0.minutes', 20)->assertJsonPath('job_profile.role', 'موظف');
        $this->assertNotEmpty($res->json('job_profile.duties'));
    }

    public function test_branch_team_page_is_for_the_branch_manager_only(): void
    {
        $branch = $this->makeBranch('أ');
        $this->makeUser(Role::EMPLOYEE, $branch, ['name' => 'موظف']);
        $manager = $this->actAs(Role::BRANCH_MANAGER, $branch);
        $this->getJson('/api/branch/team')->assertOk()->assertJsonPath('branch.id', $branch->id)->assertJsonCount(2, 'people');
        Sanctum::actingAs($this->makeUser(Role::EMPLOYEE, $branch));
        $this->getJson('/api/branch/team')->assertForbidden();
    }

    public function test_staff_performance_is_for_management_only(): void
    {
        $branch = $this->makeBranch('أ');
        $this->actAs(Role::EMPLOYEE, $branch);
        $this->getJson('/api/command/staff-performance')->assertForbidden();
        $this->actAs(Role::MANAGEMENT);
        $this->getJson('/api/command/staff-performance?days=30')->assertOk()->assertJsonStructure(['technicians', 'employees', 'people']);
    }
}
