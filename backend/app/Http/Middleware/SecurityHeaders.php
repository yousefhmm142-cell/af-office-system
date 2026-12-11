<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Safe defaults on every API answer: never framed, never sniffed into another type, no referrer,
 * nothing executes from it, and personal data is not kept in a shared browser cache.
 * Files the app opens are fetched with the token and shown from a blob, so these do not touch them.
 */
class SecurityHeaders
{
    public function handle(Request $request, Closure $next): Response
    {
        $response = $next($request);
        $h = $response->headers;

        $h->set('X-Content-Type-Options', 'nosniff');
        $h->set('X-Frame-Options', 'DENY');
        $h->set('Referrer-Policy', 'no-referrer');
        if (! $h->has('Content-Security-Policy')) {
            $h->set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
        }
        // JSON answers carry personal data: not stored on the device or by a proxy. Files keep their own rule.
        if (str_contains((string) $h->get('Content-Type'), 'json')) {
            $h->set('Cache-Control', 'no-store, private');
        }
        if ($request->isSecure() && app()->isProduction()) {
            $h->set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
        }

        return $response;
    }
}
