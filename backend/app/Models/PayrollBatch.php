<?php

namespace App\Models;

use App\Models\Concerns\HasUuid;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class PayrollBatch extends Model
{
    use HasUuid;

    protected $fillable = [
        'advance_ids', 'extra_parts', 'payment_split', 'overrides', 'uuid', 'branch_id', 'month', 'percent', 'is_final', 'title', 'status', 'total_net', 'employees_count',
        'created_by', 'approved_by', 'approved_at', 'paid_by', 'paid_at', 'calculated_at',
    ];

    protected function casts(): array
    {
        return [
            'advance_ids' => 'array',
            'extra_parts' => 'array',
            'payment_split' => 'array',
            'overrides' => 'array',
            'percent' => 'float',
            'is_final' => 'boolean',
            'total_net' => 'float',
            'employees_count' => 'integer',
            'approved_at' => 'datetime',
            'paid_at' => 'datetime',
            'calculated_at' => 'datetime',
        ];
    }

    public const METHODS = ['wallet' => 'محفظة', 'cash' => 'كاش'];

    /** Older batches may say «bank»: it is the same as the wallet now. */
    public static function method(?string $m): string
    {
        return $m === 'cash' ? 'cash' : 'wallet';
    }

    /** Every month this batch pays: its own month first, then any other months added to it. */
    public function parts(): array
    {
        return [['month' => $this->month, 'percent' => (float) $this->percent, 'is_final' => (bool) $this->is_final],
            ...array_map(fn ($p) => ['month' => $p['month'], 'percent' => (float) $p['percent'], 'is_final' => (bool) ($p['is_final'] ?? false)], $this->extra_parts ?? [])];
    }

    /** The last month the batch pays. */
    public function lastMonth(): string
    {
        return collect($this->parts())->max('month');
    }

    public function items(): HasMany
    {
        return $this->hasMany(PayrollItem::class, 'batch_id');
    }

    public function branch(): BelongsTo
    {
        return $this->belongsTo(Branch::class);
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    public function approver(): BelongsTo
    {
        return $this->belongsTo(User::class, 'approved_by');
    }
}
