<?php

namespace App\Services;

use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;

/** Leave types and each person's yearly balance: entitled + carried − approved days of that type. */
class LeaveBook
{
    public function types(bool $withInactive = false): Collection
    {
        return DB::table('leave_types')->when(! $withInactive, fn ($q) => $q->where('active', true))->orderBy('sort')->orderBy('id')->get()
            ->map(fn ($t) => ['id' => $t->id, 'code' => $t->code, 'name' => $t->name, 'annual_days' => (int) $t->annual_days,
                'paid' => (bool) $t->paid, 'deducts_balance' => (bool) $t->deducts_balance, 'active' => (bool) $t->active, 'sort' => (int) $t->sort]);
    }

    /** The type a request belongs to: the one chosen, else the one matching the old kind (annual, sick). */
    public function typeFor(string $kind, ?int $typeId): ?object
    {
        return $typeId ? DB::table('leave_types')->find($typeId)
            : (in_array($kind, ['annual', 'sick'], true) ? DB::table('leave_types')->where('code', $kind)->first() : null);
    }

    /** The old request kind that matches a type: annual and sick keep their kind, the rest are «other». */
    public static function kindOf(object $type): string
    {
        return in_array($type->code, ['annual', 'sick'], true) ? $type->code : 'other';
    }

    public function used(int $userId, int $typeId, int $year): int
    {
        return DB::table('leave_days as d')->join('leave_requests as l', 'l.id', '=', 'd.request_id')->where('l.user_id', $userId)
            ->where('l.leave_type_id', $typeId)->where('l.status', 'approved')->whereYear('d.date', $year)->count();
    }

    public function entitlement(int $userId, int $typeId, int $year): ?int
    {
        $row = DB::table('leave_balances')->where('user_id', $userId)->where('leave_type_id', $typeId)->where('year', $year)->first();

        return $row ? (int) $row->entitled + (int) $row->carried : null;
    }

    /**
     * Every type for each person in one go (two queries).
     *
     * @return array<int, list<array>> user_id => balances
     */
    public function balances(array $userIds, int $year): array
    {
        $types = $this->types();
        $rows = DB::table('leave_balances')->whereIn('user_id', $userIds)->where('year', $year)->get()->groupBy('user_id');
        $used = DB::table('leave_days as d')->join('leave_requests as l', 'l.id', '=', 'd.request_id')->whereIn('l.user_id', $userIds)
            ->where('l.status', 'approved')->whereNotNull('l.leave_type_id')->whereYear('d.date', $year)
            ->selectRaw('l.user_id, l.leave_type_id, count(*) as days')->groupBy('l.user_id', 'l.leave_type_id')->get()
            ->groupBy('user_id')->map(fn ($r) => $r->pluck('days', 'leave_type_id'));
        $out = [];
        foreach ($userIds as $id) {
            $mine = collect($rows->get($id, []))->keyBy('leave_type_id');
            $out[$id] = $types->map(function ($type) use ($mine, $used, $id) {
                $row = $mine->get($type['id']);
                $taken = (int) ($used->get($id)?->get($type['id']) ?? 0);
                $entitled = $row ? (int) $row->entitled : null;
                $carried = $row ? (int) $row->carried : 0;

                return ['type_id' => $type['id'], 'code' => $type['code'], 'name' => $type['name'], 'deducts_balance' => $type['deducts_balance'],
                    'entitled' => $entitled, 'carried' => $carried, 'used' => $taken,
                    'available' => $entitled === null ? null : max(0, $entitled + $carried - $taken)];
            })->values()->all();
        }

        return $out;
    }
}
