<?php

namespace App\Services;

use App\Support\ActorContext;
use Illuminate\Database\ConnectionInterface;

/**
 * R06 Customer & Provider Dashboard Aggregations (`F-043`, `T-DSH-01`).
 *
 * Aggregates live request counts, actionable tasks, recent orders, provider readiness,
 * verified trust/rating metrics, favorites, notifications, and unread chat counts in
 * minimal round-trips strictly scoped to the authenticated actor under PostgreSQL RLS.
 */
final class DashboardService
{
    private const RECENT_REQUESTS_LIMIT = 5;

    private const RECENT_NOTIFICATIONS_LIMIT = 5;

    private const ACTIONABLE_SCAN_LIMIT = 20;

    private const PROVIDER_SERVICES_OVERVIEW_LIMIT = 6;

    public function __construct(
        private readonly ServiceRequestService $requests,
        private readonly ProviderReadinessService $readiness,
        private readonly PublicCatalogService $catalog,
    ) {}

    /**
     * Aggregates the authenticated customer's live dashboard (`GET /api/v1/customer/dashboard`).
     *
     * @return array<string, mixed>
     */
    public function getCustomerDashboard(
        string $actorId,
        ?string $actorEmail = null,
        string $locale = 'ar',
    ): array {
        $safeLocale = $locale === 'en' ? 'en' : 'ar';

        $paginated = $this->requests->listRequests($actorId, 'customer', [
            'status' => 'all',
            'page' => 1,
            'pageSize' => self::ACTIONABLE_SCAN_LIMIT,
        ]);

        return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
            $actorId,
            $actorEmail,
            $safeLocale,
            $paginated,
        ): array {
            $profileRow = $conn->selectOne(
                'SELECT id, full_name, avatar_url, bio, city, area, phone, contact_email, created_at
                 FROM public.profiles
                 WHERE id = ?::uuid',
                [$actorId],
            );

            $fallbackName = $actorEmail !== null && str_contains($actorEmail, '@')
                ? explode('@', $actorEmail, 2)[0]
                : ($safeLocale === 'en' ? 'Customer' : 'العميل');

            $profile = [
                'id' => $actorId,
                'full_name' => ($profileRow !== null && trim((string) ($profileRow->full_name ?? '')) !== '')
                    ? trim((string) $profileRow->full_name)
                    : $fallbackName,
                'email' => $actorEmail,
                'contact_email' => $profileRow !== null && $profileRow->contact_email !== null
                    ? (string) $profileRow->contact_email
                    : null,
                'avatar_url' => $profileRow !== null && $profileRow->avatar_url !== null
                    ? (string) $profileRow->avatar_url
                    : null,
                'bio' => $profileRow !== null && $profileRow->bio !== null
                    ? (string) $profileRow->bio
                    : null,
                'city' => $profileRow !== null && $profileRow->city !== null
                    ? (string) $profileRow->city
                    : null,
                'area' => $profileRow !== null && $profileRow->area !== null
                    ? (string) $profileRow->area
                    : null,
                'phone' => $profileRow !== null && $profileRow->phone !== null
                    ? (string) $profileRow->phone
                    : null,
                'created_at' => $profileRow !== null && $profileRow->created_at !== null
                    ? (string) $profileRow->created_at
                    : null,
            ];

            $profileCompletion = $this->calculateCustomerProfileCompletion($profile);

            $favoriteProvidersCount = (int) $conn->scalar(
                'SELECT count(*)::integer FROM public.provider_favorites WHERE user_id = ?::uuid',
                [$actorId],
            );

            $notifRows = $conn->select(
                'SELECT id, recipient_id, type, title, message, related_entity_id, is_read, created_at
                 FROM public.notifications
                 WHERE recipient_id = ?::uuid
                 ORDER BY created_at DESC
                 LIMIT ?',
                [$actorId, self::RECENT_NOTIFICATIONS_LIMIT],
            );
            $unreadNotificationsCount = (int) $conn->scalar(
                'SELECT count(*)::integer FROM public.notifications WHERE recipient_id = ?::uuid AND is_read = false',
                [$actorId],
            );
            $recentNotifications = $this->mapNotifications($notifRows);

            /** @var array<int, array<string, mixed>> $scannedRequests */
            $scannedRequests = is_array($paginated['requests'] ?? null) ? $paginated['requests'] : [];
            $activeRequestIds = [];
            $unreadChatTotal = 0;
            foreach ($scannedRequests as $r) {
                $unreadChatTotal += max(0, (int) ($r['unread_chat_count'] ?? 0));
                if (in_array((string) ($r['status'] ?? ''), ['accepted', 'in_progress', 'delivered', 'revision_requested'], true)) {
                    $activeRequestIds[] = (string) $r['id'];
                }
            }

            $pendingExtensionRequestIds = $this->fetchPendingExtensionRequestIds($conn, $activeRequestIds, 'provider');
            $actionableTasks = $this->deriveCustomerActionableTasks($scannedRequests, $pendingExtensionRequestIds, $safeLocale);

            /** @var array<string, int> $statusCounts */
            $statusCounts = is_array($paginated['statusCounts'] ?? null) ? $paginated['statusCounts'] : [];
            $pending = (int) ($statusCounts['pending'] ?? 0);
            $accepted = (int) ($statusCounts['accepted'] ?? 0);
            $inProgress = (int) ($statusCounts['in_progress'] ?? 0);
            $delivered = (int) ($statusCounts['delivered'] ?? 0);
            $revisionRequested = (int) ($statusCounts['revision_requested'] ?? 0);
            $completed = (int) ($statusCounts['completed'] ?? 0);
            $rejected = (int) ($statusCounts['rejected'] ?? 0);
            $cancelled = (int) ($statusCounts['cancelled'] ?? 0);

            $stats = [
                'totalRequests' => (int) ($statusCounts['all'] ?? 0),
                'activeRequests' => $pending + $accepted + $inProgress + $delivered + $revisionRequested,
                'actionRequiredCount' => count($actionableTasks),
                'favoriteProvidersCount' => max(0, $favoriteProvidersCount),
                'pendingRequests' => $pending,
                'acceptedRequests' => $accepted,
                'inProgressRequests' => $inProgress + $delivered + $revisionRequested,
                'deliveredRequests' => $delivered,
                'revisionRequestedRequests' => $revisionRequested,
                'completedRequests' => $completed,
                'rejectedRequests' => $rejected,
                'cancelledRequests' => $cancelled,
            ];

            return [
                'ok' => true,
                'status' => 200,
                'dashboard' => [
                    'profile' => $profile,
                    'profileCompletion' => $profileCompletion,
                    'stats' => $stats,
                    'actionableTasks' => $actionableTasks,
                    'favoriteProvidersCount' => max(0, $favoriteProvidersCount),
                    'recentRequests' => array_slice($scannedRequests, 0, self::RECENT_REQUESTS_LIMIT),
                    'recentNotifications' => $recentNotifications,
                    'unreadNotificationsCount' => max(0, $unreadNotificationsCount),
                    'unreadChatCount' => $unreadChatTotal,
                ],
            ];
        });
    }

    /**
     * Aggregates the authenticated provider's live dashboard (`GET /api/v1/provider/dashboard`).
     *
     * @return array<string, mixed>
     */
    public function getProviderDashboard(
        string $actorId,
        ?string $actorEmail = null,
        string $locale = 'ar',
    ): array {
        $safeLocale = $locale === 'en' ? 'en' : 'ar';

        $paginated = $this->requests->listRequests($actorId, 'provider', [
            'status' => 'all',
            'page' => 1,
            'pageSize' => self::ACTIONABLE_SCAN_LIMIT,
        ]);

        return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
            $actorId,
            $actorEmail,
            $safeLocale,
            $paginated,
        ): array {
            $providerRow = $conn->selectOne(
                'SELECT id, user_id, slug, display_name, headline_ar, headline_en,
                        bio_ar, bio_en, city, area, skills, is_available, is_published
                 FROM public.provider_profiles
                 WHERE user_id = ?::uuid',
                [$actorId],
            );

            $profileRow = $conn->selectOne(
                'SELECT id, full_name, avatar_url, is_active, account_status
                 FROM public.profiles
                 WHERE id = ?::uuid',
                [$actorId],
            );

            $readinessBundle = $this->readiness->evaluateInConnection($conn, $actorId);

            $notifRows = $conn->select(
                'SELECT id, recipient_id, type, title, message, related_entity_id, is_read, created_at
                 FROM public.notifications
                 WHERE recipient_id = ?::uuid
                 ORDER BY created_at DESC
                 LIMIT ?',
                [$actorId, self::RECENT_NOTIFICATIONS_LIMIT],
            );
            $unreadNotificationsCount = (int) $conn->scalar(
                'SELECT count(*)::integer FROM public.notifications WHERE recipient_id = ?::uuid AND is_read = false',
                [$actorId],
            );
            $recentNotifications = $this->mapNotifications($notifRows);

            if ($providerRow === null) {
                return [
                    'ok' => true,
                    'status' => 200,
                    'dashboard' => [
                        'hasProviderProfile' => false,
                        'provider' => null,
                        'profileCompletion' => $this->calculateProviderProfileCompletion(null, 0, 0),
                        'readiness' => $readinessBundle['readiness'],
                        'ownIdentityStatus' => $readinessBundle['ownIdentityStatus'],
                        'stats' => [
                            'publishedServicesCount' => 0,
                            'totalServicesCount' => 0,
                            'pendingRequestsCount' => 0,
                            'acceptedRequestsCount' => 0,
                            'inProgressRequestsCount' => 0,
                            'activeWorkCount' => 0,
                            'pendingPaymentReviewsCount' => 0,
                            'actionRequiredCount' => 0,
                            'deliveredRequestsCount' => 0,
                            'revisionRequestedRequestsCount' => 0,
                            'completedRequestsCount' => 0,
                            'totalRequestsCount' => 0,
                            'publishedPortfolioCount' => 0,
                        ],
                        'performance' => [
                            'rating' => null,
                            'reviewCount' => 0,
                            'trustMetrics' => null,
                        ],
                        'actionableTasks' => [],
                        'services' => [],
                        'recentRequests' => [],
                        'recentNotifications' => $recentNotifications,
                        'unreadNotificationsCount' => max(0, $unreadNotificationsCount),
                        'unreadChatCount' => 0,
                    ],
                ];
            }

            $providerId = (string) $providerRow->id;

            $serviceRows = $conn->select(
                'SELECT id, slug, title_ar, title_en, pricing_model, price_amount,
                        currency_code, pricing_unit, status, is_active, created_at
                 FROM public.services
                 WHERE provider_id = ?::uuid
                 ORDER BY created_at DESC',
                [$providerId],
            );

            $allServices = array_map(static fn (object $s): array => [
                'id' => (string) $s->id,
                'slug' => (string) $s->slug,
                'title_ar' => (string) $s->title_ar,
                'title_en' => $s->title_en !== null ? (string) $s->title_en : null,
                'pricing_model' => (string) $s->pricing_model,
                'price_amount' => $s->price_amount !== null ? (float) $s->price_amount : null,
                'currency_code' => (string) ($s->currency_code ?? 'YER'),
                'pricing_unit' => $s->pricing_unit !== null ? (string) $s->pricing_unit : null,
                'is_active' => (bool) $s->is_active,
                'created_at' => (string) $s->created_at,
            ], $serviceRows);

            $publishedServicesCount = count(array_filter($allServices, static fn (array $s): bool => $s['is_active']));
            $publishedPortfolioCount = (int) $conn->scalar(
                'SELECT count(*)::integer FROM public.portfolio_items WHERE provider_id = ?::uuid AND is_published = true',
                [$providerId],
            );
            $pendingPaymentReviewsCount = (int) $conn->scalar(
                "SELECT count(*)::integer FROM public.payment_receipts WHERE provider_id = ?::uuid AND status = 'pending_review'",
                [$providerId],
            );

            $ratingRow = $conn->selectOne(
                'SELECT count(*)::integer AS cnt, ROUND(AVG(rating)::numeric, 1) AS avg_rating
                 FROM public.reviews
                 WHERE provider_id = ?::uuid
                   AND is_visible = true',
                [$providerId],
            );
            $reviewCount = $ratingRow !== null ? max(0, (int) $ratingRow->cnt) : 0;
            $rating = ($reviewCount > 0 && $ratingRow !== null && $ratingRow->avg_rating !== null)
                ? (float) $ratingRow->avg_rating
                : null;

            $trustMetricsMap = $this->catalog->fetchTrustMetricsMap($conn, [$providerId]);
            $performance = [
                'rating' => $rating,
                'reviewCount' => $reviewCount,
                'trustMetrics' => $trustMetricsMap[$providerId] ?? null,
            ];

            /** @var array<int, array<string, mixed>> $scannedRequests */
            $scannedRequests = is_array($paginated['requests'] ?? null) ? $paginated['requests'] : [];
            $activeRequestIds = [];
            $unreadChatTotal = 0;
            foreach ($scannedRequests as $r) {
                $unreadChatTotal += max(0, (int) ($r['unread_chat_count'] ?? 0));
                if (in_array((string) ($r['status'] ?? ''), ['accepted', 'in_progress', 'delivered', 'revision_requested'], true)) {
                    $activeRequestIds[] = (string) $r['id'];
                }
            }

            $pendingCustomerExtensionIds = $this->fetchPendingExtensionRequestIds($conn, $activeRequestIds, 'customer');
            $actionableTasks = $this->deriveProviderActionableTasks($scannedRequests, $pendingCustomerExtensionIds, $safeLocale);

            /** @var array<string, int> $statusCounts */
            $statusCounts = is_array($paginated['statusCounts'] ?? null) ? $paginated['statusCounts'] : [];
            $pending = (int) ($statusCounts['pending'] ?? 0);
            $accepted = (int) ($statusCounts['accepted'] ?? 0);
            $inProgress = (int) ($statusCounts['in_progress'] ?? 0);
            $delivered = (int) ($statusCounts['delivered'] ?? 0);
            $revisionRequested = (int) ($statusCounts['revision_requested'] ?? 0);
            $completed = (int) ($statusCounts['completed'] ?? 0);

            $skills = $this->parsePgTextArray($providerRow->skills ?? null);
            $providerSummary = [
                'id' => $providerId,
                'user_id' => (string) $providerRow->user_id,
                'slug' => (string) $providerRow->slug,
                'display_name' => trim((string) ($providerRow->display_name ?? '')) !== ''
                    ? (string) $providerRow->display_name
                    : ($profileRow !== null && trim((string) ($profileRow->full_name ?? '')) !== ''
                        ? (string) $profileRow->full_name
                        : ($actorEmail !== null && str_contains($actorEmail, '@') ? explode('@', $actorEmail, 2)[0] : '')),
                'headline_ar' => $providerRow->headline_ar !== null ? (string) $providerRow->headline_ar : null,
                'headline_en' => $providerRow->headline_en !== null ? (string) $providerRow->headline_en : null,
                'bio_ar' => $providerRow->bio_ar !== null ? (string) $providerRow->bio_ar : null,
                'bio_en' => $providerRow->bio_en !== null ? (string) $providerRow->bio_en : null,
                'city' => $providerRow->city !== null ? (string) $providerRow->city : null,
                'area' => $providerRow->area !== null ? (string) $providerRow->area : null,
                'skills' => $skills,
                'is_available' => (bool) $providerRow->is_available,
                'is_published' => (bool) $providerRow->is_published,
                'avatar_url' => $profileRow !== null && $profileRow->avatar_url !== null ? (string) $profileRow->avatar_url : null,
            ];

            $stats = [
                'publishedServicesCount' => $publishedServicesCount,
                'totalServicesCount' => count($allServices),
                'pendingRequestsCount' => $pending,
                'acceptedRequestsCount' => $accepted,
                'inProgressRequestsCount' => $inProgress + $delivered + $revisionRequested,
                'activeWorkCount' => $accepted + $inProgress + $delivered + $revisionRequested,
                'pendingPaymentReviewsCount' => max(0, $pendingPaymentReviewsCount),
                'actionRequiredCount' => count($actionableTasks),
                'deliveredRequestsCount' => $delivered,
                'revisionRequestedRequestsCount' => $revisionRequested,
                'completedRequestsCount' => $completed,
                'totalRequestsCount' => (int) ($statusCounts['all'] ?? 0),
                'publishedPortfolioCount' => max(0, $publishedPortfolioCount),
            ];

            $profileCompletion = $this->calculateProviderProfileCompletion(
                $providerSummary,
                $publishedServicesCount,
                $publishedPortfolioCount,
            );

            return [
                'ok' => true,
                'status' => 200,
                'dashboard' => [
                    'hasProviderProfile' => true,
                    'provider' => $providerSummary,
                    'profileCompletion' => $profileCompletion,
                    'readiness' => $readinessBundle['readiness'],
                    'ownIdentityStatus' => $readinessBundle['ownIdentityStatus'],
                    'stats' => $stats,
                    'performance' => $performance,
                    'actionableTasks' => $actionableTasks,
                    'services' => array_slice($allServices, 0, self::PROVIDER_SERVICES_OVERVIEW_LIMIT),
                    'recentRequests' => array_slice($scannedRequests, 0, self::RECENT_REQUESTS_LIMIT),
                    'recentNotifications' => $recentNotifications,
                    'unreadNotificationsCount' => max(0, $unreadNotificationsCount),
                    'unreadChatCount' => $unreadChatTotal,
                ],
            ];
        });
    }

    /**
     * @param  array<int, string>  $requestIds
     * @return array<string, true>
     */
    private function fetchPendingExtensionRequestIds(
        ConnectionInterface $conn,
        array $requestIds,
        string $requestedByRole,
    ): array {
        if ($requestIds === []) {
            return [];
        }

        $ph = implode(', ', array_fill(0, count($requestIds), '?::uuid'));
        $rows = $conn->select(
            "SELECT request_id
             FROM public.request_deadline_extensions
             WHERE request_id IN ({$ph})
               AND status = 'pending_approval'
               AND requested_by_role = ?",
            [...$requestIds, $requestedByRole],
        );

        $map = [];
        foreach ($rows as $row) {
            $map[(string) $row->request_id] = true;
        }

        return $map;
    }

    /**
     * @param  array<string, mixed>  $profile
     * @return array<string, mixed>
     */
    private function calculateCustomerProfileCompletion(array $profile): array
    {
        $steps = [
            'full_name' => mb_strlen(trim((string) ($profile['full_name'] ?? '')), 'UTF-8') >= 2,
            'avatar_url' => trim((string) ($profile['avatar_url'] ?? '')) !== '',
            'bio' => mb_strlen(trim((string) ($profile['bio'] ?? '')), 'UTF-8') >= 10,
            'location' => trim((string) ($profile['city'] ?? '')) !== '',
            'contact' => trim((string) ($profile['phone'] ?? '')) !== ''
                || trim((string) ($profile['contact_email'] ?? '')) !== '',
        ];

        $completed = 0;
        $missing = [];
        foreach ($steps as $key => $done) {
            if ($done) {
                $completed++;
            } else {
                $missing[] = $key;
            }
        }
        $total = count($steps);

        return [
            'percentage' => (int) round(($completed / $total) * 100),
            'completedCount' => $completed,
            'totalCount' => $total,
            'isComplete' => $completed === $total,
            'missingFields' => $missing,
        ];
    }

    /**
     * @param  array<string, mixed>|null  $provider
     * @return array<string, mixed>
     */
    private function calculateProviderProfileCompletion(
        ?array $provider,
        int $publishedServicesCount,
        int $publishedPortfolioCount,
    ): array {
        $all = ['display_name', 'headline', 'bio', 'city', 'skills', 'services', 'portfolio'];
        $total = count($all);
        if ($provider === null) {
            return [
                'percentage' => 0,
                'completedCount' => 0,
                'totalCount' => $total,
                'isComplete' => false,
                'missingMilestones' => $all,
            ];
        }

        $missing = [];
        if (mb_strlen(trim((string) ($provider['display_name'] ?? '')), 'UTF-8') < 2) {
            $missing[] = 'display_name';
        }
        if (trim((string) ($provider['headline_ar'] ?? '')) === '' && trim((string) ($provider['headline_en'] ?? '')) === '') {
            $missing[] = 'headline';
        }
        if (trim((string) ($provider['bio_ar'] ?? '')) === '' && trim((string) ($provider['bio_en'] ?? '')) === '') {
            $missing[] = 'bio';
        }
        if (trim((string) ($provider['city'] ?? '')) === '') {
            $missing[] = 'city';
        }
        if (! is_array($provider['skills'] ?? null) || count($provider['skills']) === 0) {
            $missing[] = 'skills';
        }
        if ($publishedServicesCount <= 0) {
            $missing[] = 'services';
        }
        if ($publishedPortfolioCount <= 0) {
            $missing[] = 'portfolio';
        }

        $completed = $total - count($missing);

        return [
            'percentage' => (int) round(($completed / $total) * 100),
            'completedCount' => $completed,
            'totalCount' => $total,
            'isComplete' => $missing === [],
            'missingMilestones' => $missing,
        ];
    }

    /**
     * @param  array<int, array<string, mixed>>  $requests
     * @param  array<string, true>  $pendingExtensionIds
     * @return array<int, array<string, mixed>>
     */
    private function deriveCustomerActionableTasks(
        array $requests,
        array $pendingExtensionIds,
        string $locale,
    ): array {
        $tasks = [];
        foreach ($requests as $req) {
            $id = (string) ($req['id'] ?? '');
            $status = (string) ($req['status'] ?? '');
            $agreementStatus = (string) ($req['agreement_status'] ?? 'not_set');
            $paymentStatus = (string) ($req['payment_status'] ?? 'not_uploaded');
            $isFree = (bool) ($req['agreement_is_free'] ?? false);
            $kind = null;

            if ($status === 'delivered') {
                $kind = 'review_delivery';
            } elseif (isset($pendingExtensionIds[$id])) {
                $kind = 'decide_extension';
            } elseif ($status === 'accepted' && $agreementStatus === 'pending_customer_approval') {
                $kind = 'approve_agreement';
            } elseif (
                $status === 'accepted'
                && $agreementStatus === 'approved'
                && ! $isFree
                && in_array($paymentStatus, ['not_uploaded', 'rejected'], true)
            ) {
                $kind = 'submit_payment';
            }

            if ($kind === null) {
                continue;
            }

            $svc = is_array($req['service'] ?? null) ? $req['service'] : [];
            $serviceTitle = $locale === 'en'
                ? (string) (($svc['title_en'] ?? '') ?: ($svc['title_ar'] ?? ''))
                : (string) ($svc['title_ar'] ?? '');
            $prov = is_array($req['provider'] ?? null) ? $req['provider'] : [];

            $tasks[] = [
                'requestId' => $id,
                'kind' => $kind,
                'serviceTitle' => $serviceTitle,
                'providerName' => (string) ($prov['display_name'] ?? ''),
                'href' => "/customer/requests/{$id}",
                'createdAt' => (string) ($req['created_at'] ?? ''),
                'hasActiveDispute' => (bool) ($req['has_active_dispute'] ?? false),
            ];
        }

        return $tasks;
    }

    /**
     * @param  array<int, array<string, mixed>>  $requests
     * @param  array<string, true>  $pendingExtensionIds
     * @return array<int, array<string, mixed>>
     */
    private function deriveProviderActionableTasks(
        array $requests,
        array $pendingExtensionIds,
        string $locale,
    ): array {
        $tasks = [];
        foreach ($requests as $req) {
            $id = (string) ($req['id'] ?? '');
            $status = (string) ($req['status'] ?? '');
            $agreementStatus = (string) ($req['agreement_status'] ?? 'not_set');
            $paymentStatus = (string) ($req['payment_status'] ?? 'not_uploaded');
            $kind = null;

            if ($status === 'pending') {
                $kind = 'respond_incoming';
            } elseif ($paymentStatus === 'pending_review') {
                $kind = 'review_payment_receipt';
            } elseif ($status === 'revision_requested') {
                $kind = 'handle_revision';
            } elseif (isset($pendingExtensionIds[$id])) {
                $kind = 'decide_extension';
            } elseif ($status === 'accepted' && in_array($agreementStatus, ['not_set', 'rejected'], true)) {
                $kind = 'propose_agreement';
            } elseif ($status === 'in_progress') {
                $kind = 'submit_delivery';
            }

            if ($kind === null) {
                continue;
            }

            $svc = is_array($req['service'] ?? null) ? $req['service'] : [];
            $serviceTitle = $locale === 'en'
                ? (string) (($svc['title_en'] ?? '') ?: ($svc['title_ar'] ?? ''))
                : (string) ($svc['title_ar'] ?? '');
            $cust = is_array($req['customer'] ?? null) ? $req['customer'] : [];

            $tasks[] = [
                'requestId' => $id,
                'kind' => $kind,
                'serviceTitle' => $serviceTitle,
                'customerName' => (string) ($cust['full_name'] ?? ''),
                'href' => "/provider/requests/{$id}",
                'chatHref' => "/provider/requests/{$id}/chat",
                'createdAt' => (string) ($req['created_at'] ?? ''),
                'hasActiveDispute' => (bool) ($req['has_active_dispute'] ?? false),
            ];
        }

        return $tasks;
    }

    /**
     * @param  array<int, object>  $rows
     * @return array<int, array<string, mixed>>
     */
    private function mapNotifications(array $rows): array
    {
        return array_map(static fn (object $n): array => [
            'id' => (string) $n->id,
            'recipient_id' => (string) $n->recipient_id,
            'type' => (string) $n->type,
            'title' => (string) $n->title,
            'message' => (string) $n->message,
            'related_entity_id' => $n->related_entity_id !== null ? (string) $n->related_entity_id : null,
            'is_read' => (bool) $n->is_read,
            'created_at' => (string) $n->created_at,
        ], $rows);
    }

    /**
     * @return array<int, string>
     */
    private function parsePgTextArray(mixed $raw): array
    {
        if (is_array($raw)) {
            return array_values(array_filter(array_map('strval', $raw), static fn (string $v): bool => $v !== ''));
        }
        if (! is_string($raw)) {
            return [];
        }
        $trimmed = trim($raw);
        if ($trimmed === '' || $trimmed === '{}') {
            return [];
        }
        if (str_starts_with($trimmed, '[') && str_ends_with($trimmed, ']')) {
            $decoded = json_decode($trimmed, true);

            return is_array($decoded) ? array_values(array_map('strval', $decoded)) : [];
        }
        if (str_starts_with($trimmed, '{') && str_ends_with($trimmed, '}')) {
            $inner = substr($trimmed, 1, -1);
            if ($inner === '') {
                return [];
            }

            return array_values(array_filter(array_map(
                static fn (string $item): string => trim($item, " \t\n\r\0\x0B\""),
                str_getcsv($inner, ',', '"', '\\'),
            ), static fn (string $v): bool => $v !== ''));
        }

        return [];
    }
}
