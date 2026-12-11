<?php

namespace Tests\Feature;

use App\Models\Role;
use Tests\TestCase;

class PerfSecurityTest extends TestCase
{
    public function test_a_second_lock_within_a_day_lasts_twice_as_long(): void
    {
        $this->makeUser(Role::EMPLOYEE, $this->makeBranch(), ['username' => 'ahmad']);
        $wrong = function () {
            for ($i = 0; $i < 5; $i++) {
                $this->postJson('/api/auth/login', ['username' => 'ahmad', 'password' => 'wrong'])->assertStatus(422);
            }
        };
        $wrong();
        $this->travel(16)->minutes();
        $wrong();
        // 16 minutes after the second lock began it is still closed (it lasts 30), and opens after 31.
        $this->travel(16)->minutes();
        $this->postJson('/api/auth/login', ['username' => 'ahmad', 'password' => 'secret123'])->assertStatus(423);
        $this->travel(15)->minutes();
        $this->postJson('/api/auth/login', ['username' => 'ahmad', 'password' => 'secret123'])->assertOk();
    }

    public function test_api_answers_carry_security_headers_and_are_not_cached(): void
    {
        $response = $this->getJson('/api/setup');
        $response->assertHeader('X-Frame-Options', 'DENY')->assertHeader('X-Content-Type-Options', 'nosniff')
            ->assertHeader('Referrer-Policy', 'no-referrer');
        $this->assertStringContainsString('no-store', (string) $response->headers->get('Cache-Control'));
    }

    public function test_attendance_days_range_is_limited(): void
    {
        $this->actAs(Role::HR);
        $this->getJson('/api/attendance/days?from=2026-01-01&to=2026-03-15')->assertStatus(422)->assertJsonValidationErrors('to');
        $this->getJson('/api/attendance/days?from=2026-01-01&to=2026-02-15')->assertOk();
    }
}
