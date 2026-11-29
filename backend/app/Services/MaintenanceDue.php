<?php

namespace App\Services;

use Carbon\CarbonImmutable;

class MaintenanceDue
{
    /** Same newest-first, hours-or-days schedule as maintenance.ts. */
    public function schedule(int $generatorId, iterable $reports, array $plan, CarbonImmutable $today): array
    {
        $sorted = collect($reports)->sortByDesc('date');
        $settings = config('operations.maintenance');
        $items = [];
        foreach (array_replace(['oil_change' => ['hours' => $settings['oil_due_hours']]], $plan) as $kind => $every) {
            if (empty($every['hours']) && empty($every['days'])) {
                continue;
            }
            $hours = 0;
            $lastDate = null;
            foreach ($sorted as $report) {
                foreach ($report['figures']['maintenance'] ?? [] as $maintenance) {
                    if ((int) $maintenance['generatorId'] === $generatorId && in_array($kind, $maintenance['types'], true)) {
                        $lastDate = $report['date'];
                        break 2;
                    }
                }
                $log = collect($report['figures']['generators'] ?? [])->firstWhere('generatorId', $generatorId);
                if (($log['didRun'] ?? false) === true) {
                    $hours += $log['runHours'] ?? 0;
                }
            }
            $hoursSince = $lastDate ? round($hours) : null;
            $daysSince = $lastDate ? max(0, CarbonImmutable::parse($lastDate, $today->timezone)->diffInDays($today->startOfDay())) : null;
            $shares = [];
            if ($lastDate && ! empty($every['hours'])) {
                $shares[] = $hoursSince / $every['hours'];
            }
            if ($lastDate && ! empty($every['days'])) {
                $shares[] = $daysSince / $every['days'];
            }
            $share = $shares ? max($shares) : null;
            $warn = $kind === 'oil_change' && ! empty($every['hours']) ? $settings['oil_warn_hours'] / $every['hours'] : $settings['warn_share'];
            $items[$kind] = [
                'lastDate' => $lastDate, 'hoursSince' => $hoursSince, 'daysSince' => $daysSince, 'share' => $share,
                'state' => $share === null ? 'unknown' : ($share >= 1 ? 'due' : ($share >= $warn ? 'soon' : 'ok')),
            ];
        }

        return $items;
    }
}
