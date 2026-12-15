<?php

namespace App\Models;

use App\Models\Concerns\HasUuid;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Laravel\Sanctum\HasApiTokens;

class User extends Authenticatable
{
    use HasApiTokens, HasFactory, HasUuid, SoftDeletes;

    protected $fillable = [
        'uuid', 'name', 'username', 'password', 'role_id', 'branch_id', 'is_active', 'must_change_password', 'needs_profile_completion',
    ];

    protected $hidden = ['password', 'handoff_code', 'failed_logins', 'locked_until'];

    /** Effective permissions for this request: key => scope (filled by App\Support\Access). */
    public ?array $accessCache = null;

    protected function casts(): array
    {
        return [
            'password' => 'hashed',
            'handoff_code' => 'encrypted',
            'is_active' => 'boolean',
            'must_change_password' => 'boolean',
            'needs_profile_completion' => 'boolean',
            'failed_logins' => 'integer',
            'locked_until' => 'datetime',
            'last_login_at' => 'datetime',
            'password_changed_at' => 'datetime',
        ];
    }

    /** Every account has an employee file, made with it. */
    protected static function booted(): void
    {
        static::created(fn (User $user) => Employee::firstOrCreate(['user_id' => $user->id]));
    }

    public function employee(): HasOne
    {
        return $this->hasOne(Employee::class);
    }

    public function role(): BelongsTo
    {
        return $this->belongsTo(Role::class);
    }

    public function branch(): BelongsTo
    {
        return $this->belongsTo(Branch::class);
    }

    public function permissionOverrides(): BelongsToMany
    {
        return $this->belongsToMany(Permission::class, 'user_permissions')->withPivot('effect', 'scope', 'granted_by')->withTimestamps();
    }

    public function isSuperAdmin(): bool
    {
        return in_array($this->role?->key, Role::FULL, true);
    }

    public function level(): int
    {
        return (int) ($this->role?->level ?? 0);
    }

    /** Usernames are compared trimmed and lower-cased (Latin letters); Arabic letters stay as typed. */
    public static function normalizeUsername(string $username): string
    {
        return mb_strtolower(trim($username));
    }
}
