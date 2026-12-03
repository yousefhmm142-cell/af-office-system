<?php

namespace Tests\Feature;

use App\Models\Role;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class StaffWorkspaceTest extends TestCase
{
    public function test_identity_and_wallet_preserve_leading_zero_and_reject_incomplete_replacements(): void
    {
        $employee = $this->actAs(Role::EMPLOYEE, $this->makeBranch());
        $url = "/api/employees/$employee->id/personal";
        foreach (['national_id', 'account_holder_national_id'] as $field) {
            foreach ([null, '12345678', '1234567890', 'x23456789'] as $invalid) {
                $this->patchJson($url, [$field => $invalid])->assertUnprocessable()->assertJsonValidationErrors($field);
            }
            $this->patchJson($url, [$field => '012345678'])->assertOk()->assertJsonPath("personal.$field", '012345678');
        }
    }

    public function test_photo_replacement_and_duties_respect_file_access(): void
    {
        Storage::fake('local');
        $employee = $this->actAs(Role::EMPLOYEE, $this->makeBranch());
        $url = "/api/employees/$employee->id/avatar";
        $png = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5e0AAAAASUVORK5CYII=');
        $this->postJson($url, ['avatar' => UploadedFile::fake()->createWithContent('portrait.png', $png)])->assertOk();
        $first = $employee->employee()->value('avatar_path');
        $this->get($url)->assertOk();
        $this->postJson($url, ['avatar' => UploadedFile::fake()->createWithContent('new.png', $png)])->assertOk();
        Storage::disk('local')->assertMissing($first);
        $this->postJson($url, ['avatar' => UploadedFile::fake()->createWithContent('invalid.png', 'invalid')])->assertUnprocessable();
        $this->actAs(Role::BRANCH_MANAGER, $this->makeBranch('آخر'));
        $this->getJson($url)->assertForbidden();
        $job = "/api/employees/$employee->id/job";
        $this->patchJson($job, ['job_duties' => 'فحص المولدات'])->assertForbidden();
        $this->actAs(Role::HR);
        $this->patchJson($job, ['job_duties' => 'فحص المولدات', 'personal_responsibilities' => 'متابعة مولد الفرع'])
            ->assertOk()->assertJsonPath('job.personal_responsibilities', 'متابعة مولد الفرع');
    }

    public function test_sender_role_notifications_and_activity_follow_the_viewer(): void
    {
        $branch = $this->makeBranch();
        $manager = $this->makeUser(Role::BRANCH_MANAGER, $branch);
        $hr = $this->makeUser(Role::HR);
        $employee = $this->actAs(Role::EMPLOYEE, $branch);
        $message = $this->postJson('/api/messages', ['to' => [$manager->id], 'subject' => 'طلب متابعة', 'body' => 'نص خاص'])
            ->assertCreated()->json('message.id');
        $this->getJson('/api/staff-activity')->assertForbidden();
        $this->getJson("/api/staff-activity?employee=$employee->id")->assertOk()->assertJsonPath('events.0.kind', 'message');
        Sanctum::actingAs($manager);
        $this->getJson('/api/staff-activity')->assertOk()->assertJsonPath('events.0.user_id', $employee->id)->assertDontSee('نص خاص');
        $forward = $this->postJson('/api/messages', ['to' => [$hr->id], 'subject' => 'رفع الطلب', 'body' => 'للمراجعة', 'forward_of' => $message])
            ->assertCreated()->json('message.id');
        Sanctum::actingAs($hr);
        $this->getJson('/api/messages/unread')->assertOk()->assertJsonPath('messages.0.sender.role', 'مدير الفرع');
        $this->getJson("/api/messages/$forward")->assertOk()->assertJsonPath('thread.0.forwarded.sender.role', 'موظف');
        $this->actAs(Role::BRANCH_MANAGER, $this->makeBranch('فرع آخر'));
        $this->getJson("/api/staff-activity?employee=$employee->id")->assertForbidden();
        $this->getJson('/api/staff-activity')->assertOk()->assertJsonCount(0, 'events');
    }
}
