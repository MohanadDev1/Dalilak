<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\PaymentGateCalculator;
use App\Support\PaymentMethodValidator;
use App\Support\RealtimeBroadcaster;
use Illuminate\Database\ConnectionInterface;
use Throwable;

/**
 * R05 Service Request Creation, Atomic Duplicate Guard (`062`), 8-State / 6-Stage Lifecycle,
 * Explicit Action Transitions, and Privacy-Safe Counterpart Projection (`F-035`, `F-036`,
 * `T-REQ-01`, `T-REQ-02`, `T-CONC-03`, `T-SEC-19`).
 *
 * Security & Domain Invariants:
 * - Preserves all 8 statuses: `pending`, `accepted`, `in_progress`, `delivered`,
 *   `revision_requested`, `completed`, `rejected`, `cancelled`.
 * - Self-booking is unconditionally blocked (`403 SELF_REQUEST_FORBIDDEN`).
 * - Duplicate active/disputed `(customer, provider, service)` requests are serialized
 *   atomically via PostgreSQL advisory lock `062` (`409 ACTIVE_REQUEST_EXISTS`).
 * - Remote requests ALWAYS store `location = NULL`.
 * - Order chat context is active immediately upon request creation (`pending` is an open chat status).
 * - Acceptance rechecks provider availability, publication, ownership, trust, restrictions,
 *   and paid-remote payment-receiving method, and NEVER completes an order.
 * - Execution start (`start_execution`) flows strictly through `start_service_request_execution`
 *   RPC and enforces approved agreement + payment gate.
 * - Delivery-dependent transitions (`deliver`, `request_revision`, `complete`) remain explicitly
 *   closed until R06; providers can NEVER unilaterally complete orders.
 * - Counterpart contact details are projected strictly through `public.get_request_counterpart_profile`
 *   for verified request participants only.
 */
final class ServiceRequestService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    private const ALL_STATUSES = [
        'pending',
        'accepted',
        'in_progress',
        'delivered',
        'revision_requested',
        'completed',
        'rejected',
        'cancelled',
    ];

    private const ACTIVE_STATUSES = [
        'pending',
        'accepted',
        'in_progress',
        'delivered',
        'revision_requested',
    ];

    private const TERMINAL_STATUSES = [
        'completed',
        'rejected',
        'cancelled',
    ];

    public function __construct(
        private readonly RequestPaymentService $payments,
        private readonly RequestDeliveryService $deliveries,
        private readonly RequestDeadlineService $deadlines,
        private readonly RequestDisputeService $disputes,
        private readonly OrderChatService $chat,
        private readonly RealtimeBroadcaster $realtime,
    ) {}

    /**
     * Prepares new-request page initialization data (`GET /api/v1/requests/init/{serviceId}`).
     *
     * @return array<string, mixed>
     */
    public function getRequestInitData(string $actorId, string $serviceId): array
    {
        if (! $this->isUuid($serviceId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($actorId, $serviceId): array {
            $service = $conn->selectOne(
                'SELECT id, slug, title_ar, title_en, description_ar, description_en,
                        pricing_model, price_amount, currency_code, pricing_unit,
                        delivery_type, city, area, cover_image_url, status, is_active, provider_id
                 FROM public.services
                 WHERE id = ?::uuid
                   AND is_active = true
                   AND status = \'published\'',
                [$serviceId],
            );

            if ($service === null) {
                return ['ok' => false, 'status' => 404, 'errorCode' => 'SERVICE_UNAVAILABLE'];
            }

            $provider = $conn->selectOne(
                'SELECT pp.id, pp.slug, pp.display_name, pp.headline_ar, pp.headline_en,
                        pp.user_id, pp.is_available, pp.is_published,
                        pub.avatar_url
                 FROM public.provider_profiles pp
                 LEFT JOIN public.public_profiles pub ON pub.id = pp.user_id
                 WHERE pp.id = ?::uuid
                   AND pp.is_published = true
                   AND pp.is_available = true',
                [(string) $service->provider_id],
            );

            if ($provider === null) {
                return ['ok' => false, 'status' => 404, 'errorCode' => 'PROVIDER_UNAVAILABLE'];
            }

            $customerProfile = $conn->selectOne(
                'SELECT id, full_name, avatar_url, city, area, phone FROM public.profiles WHERE id = ?::uuid',
                [$actorId],
            );

            $existingActive = $conn->selectOne(
                'SELECT id, status, has_active_dispute
                 FROM public.service_requests
                 WHERE customer_id = ?::uuid
                   AND provider_id = ?::uuid
                   AND service_id = ?::uuid
                   AND (
                       status IN (\'pending\', \'accepted\', \'in_progress\', \'delivered\', \'revision_requested\')
                       OR COALESCE(has_active_dispute, false) = true
                   )
                 ORDER BY created_at DESC
                 LIMIT 1',
                [$actorId, (string) $provider->id, (string) $service->id],
            );

            return [
                'ok' => true,
                'status' => 200,
                'init' => [
                    'service' => [
                        'id' => (string) $service->id,
                        'slug' => (string) $service->slug,
                        'title_ar' => (string) $service->title_ar,
                        'title_en' => $service->title_en !== null ? (string) $service->title_en : null,
                        'description_ar' => (string) ($service->description_ar ?? ''),
                        'description_en' => $service->description_en !== null ? (string) $service->description_en : null,
                        'pricing_model' => (string) $service->pricing_model,
                        'price_amount' => $service->price_amount !== null ? (float) $service->price_amount : null,
                        'currency_code' => (string) ($service->currency_code ?? 'YER'),
                        'pricing_unit' => $service->pricing_unit !== null ? (string) $service->pricing_unit : null,
                        'delivery_type' => (string) $service->delivery_type,
                        'city' => $service->city !== null ? (string) $service->city : null,
                        'area' => $service->area !== null ? (string) $service->area : null,
                        'cover_image_url' => $service->cover_image_url !== null ? (string) $service->cover_image_url : null,
                        'status' => (string) $service->status,
                        'is_active' => (bool) $service->is_active,
                        'provider_id' => (string) $service->provider_id,
                    ],
                    'provider' => [
                        'id' => (string) $provider->id,
                        'slug' => (string) $provider->slug,
                        'display_name' => (string) $provider->display_name,
                        'headline_ar' => $provider->headline_ar !== null ? (string) $provider->headline_ar : null,
                        'headline_en' => $provider->headline_en !== null ? (string) $provider->headline_en : null,
                        'user_id' => (string) $provider->user_id,
                        'is_available' => (bool) $provider->is_available,
                        'is_published' => (bool) $provider->is_published,
                        'avatar_url' => $provider->avatar_url !== null ? (string) $provider->avatar_url : null,
                    ],
                    'customerProfile' => $customerProfile !== null ? [
                        'id' => (string) $customerProfile->id,
                        'full_name' => $customerProfile->full_name !== null ? (string) $customerProfile->full_name : null,
                        'avatar_url' => $customerProfile->avatar_url !== null ? (string) $customerProfile->avatar_url : null,
                        'city' => $customerProfile->city !== null ? (string) $customerProfile->city : null,
                        'area' => $customerProfile->area !== null ? (string) $customerProfile->area : null,
                        'phone' => $customerProfile->phone !== null ? (string) $customerProfile->phone : null,
                    ] : null,
                    'existingActiveRequest' => $existingActive !== null ? [
                        'id' => (string) $existingActive->id,
                        'status' => $this->normalizeStatus((string) $existingActive->status),
                        'hasActiveDispute' => (bool) $existingActive->has_active_dispute,
                    ] : null,
                ],
            ];
        });
    }

    /**
     * Lists paginated service requests for customer or provider role with exact per-status counts.
     *
     * @param  array<string, mixed>  $filters
     * @return array<string, mixed>
     */
    public function listRequests(string $actorId, string $role, array $filters = []): array
    {
        $normalizedRole = $role === 'provider' ? 'provider' : 'customer';
        $page = max(1, (int) ($filters['page'] ?? 1));
        $pageSize = max(1, min((int) ($filters['pageSize'] ?? 10), 50));

        $rawStatus = strtolower(trim((string) ($filters['status'] ?? 'all')));
        $effectiveStatus = $rawStatus === 'all' || $rawStatus === ''
            ? 'all'
            : (in_array($rawStatus, self::ALL_STATUSES, true) || $rawStatus === 'declined'
                ? $this->normalizeStatus($rawStatus)
                : 'all');

        $rawGroup = strtolower(trim((string) ($filters['group'] ?? 'all')));
        $effectiveGroup = in_array($rawGroup, ['all', 'active', 'action_required', 'closed'], true)
            ? $rawGroup
            : 'all';

        return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
            $actorId,
            $normalizedRole,
            $page,
            $pageSize,
            $effectiveStatus,
            $effectiveGroup,
        ): array {
            $emptyCounts = $this->zeroStatusCounts();
            $providerId = null;

            if ($normalizedRole === 'provider') {
                $providerRow = $conn->selectOne(
                    'SELECT id FROM public.provider_profiles WHERE user_id = ?::uuid',
                    [$actorId],
                );
                if ($providerRow === null) {
                    return [
                        'ok' => true,
                        'status' => 200,
                        'role' => 'provider',
                        'hasProviderProfile' => false,
                        'providerId' => null,
                        'requests' => [],
                        'totalCount' => 0,
                        'page' => $page,
                        'pageSize' => $pageSize,
                        'totalPages' => 1,
                        'statusCounts' => $emptyCounts,
                    ];
                }
                $providerId = (string) $providerRow->id;
            }

            $filterCol = $normalizedRole === 'provider' ? 'provider_id' : 'customer_id';
            $filterVal = $normalizedRole === 'provider' ? $providerId : $actorId;

            $countRows = $conn->select(
                "SELECT status, count(*)::integer AS cnt FROM public.service_requests WHERE {$filterCol} = ?::uuid GROUP BY status",
                [$filterVal],
            );
            $statusCounts = $emptyCounts;
            foreach ($countRows as $c) {
                $norm = $this->normalizeStatus((string) $c->status);
                $statusCounts[$norm] += (int) $c->cnt;
                $statusCounts['all'] += (int) $c->cnt;
            }

            $where = ["{$filterCol} = ?::uuid"];
            $bindings = [$filterVal];

            if ($effectiveStatus === 'rejected') {
                $where[] = "status IN ('rejected', 'declined')";
            } elseif ($effectiveStatus !== 'all') {
                $where[] = 'status = ?';
                $bindings[] = $effectiveStatus;
            } elseif ($effectiveGroup === 'active') {
                $where[] = "status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')";
            } elseif ($effectiveGroup === 'action_required') {
                $where[] = $normalizedRole === 'provider'
                    ? "status IN ('pending', 'accepted', 'revision_requested')"
                    : "status IN ('accepted', 'delivered')";
            } elseif ($effectiveGroup === 'closed') {
                $where[] = "status IN ('completed', 'rejected', 'declined', 'cancelled')";
            }

            $whereSql = implode(' AND ', $where);
            $totalCount = (int) $conn->scalar(
                "SELECT count(*)::integer FROM public.service_requests WHERE {$whereSql}",
                $bindings,
            );
            $totalPages = max(1, (int) ceil($totalCount / $pageSize));
            $offset = ($page - 1) * $pageSize;

            $rows = $conn->select(
                "SELECT * FROM public.service_requests WHERE {$whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?",
                [...$bindings, $pageSize, $offset],
            );

            $enriched = $this->enrichRequestRows($conn, $rows, $actorId, false);

            $payload = [
                'ok' => true,
                'status' => 200,
                'role' => $normalizedRole,
                'requests' => $enriched,
                'totalCount' => $totalCount,
                'page' => $page,
                'pageSize' => $pageSize,
                'totalPages' => $totalPages,
                'statusCounts' => $statusCounts,
            ];

            if ($normalizedRole === 'provider') {
                $payload['hasProviderProfile'] = true;
                $payload['providerId'] = $providerId;
            }

            return $payload;
        });
    }

    /**
     * Creates a new service request in `pending` status with atomic duplicate guard (`062`),
     * self-order protection, remote null-location enforcement, and active order chat context.
     *
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    public function createRequest(string $actorId, array $input): array
    {
        $serviceId = trim((string) ($input['serviceId'] ?? $input['service_id'] ?? ''));
        $providerId = trim((string) ($input['providerId'] ?? $input['provider_id'] ?? ''));
        $description = trim((string) ($input['description'] ?? ''));
        $deliveryType = strtolower(trim((string) ($input['deliveryType'] ?? $input['delivery_type'] ?? '')));
        $rawLocation = $input['location'] ?? null;

        if (! $this->isUuid($serviceId) || ! $this->isUuid($providerId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $descLen = mb_strlen($description, 'UTF-8');
        if ($descLen < 10 || $descLen > 3000) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        if (! in_array($deliveryType, ['in_person', 'remote', 'both'], true)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        // Strict business invariant (`T-REQ-02`): remote requests ALWAYS hide/store NULL location
        $location = null;
        if ($deliveryType !== 'remote') {
            $trimmedLocation = is_string($rawLocation) ? trim($rawLocation) : '';
            $locLen = mb_strlen($trimmedLocation, 'UTF-8');
            if ($locLen < 2 || $locLen > 250) {
                return ['ok' => false, 'status' => 422, 'errorCode' => 'LOCATION_REQUIRED'];
            }
            $location = $trimmedLocation;
        }

        try {
            return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
                $actorId,
                $serviceId,
                $providerId,
                $description,
                $deliveryType,
                $location,
            ): array {
                // Trust capability check for creating orders
                $trustRaw = $conn->scalar(
                    "SELECT app_private.evaluate_actor_trust_capability('create_service_request')",
                );
                $trust = is_string($trustRaw) ? json_decode($trustRaw, true) : null;
                if (is_array($trust) && ($trust['allowed'] ?? true) === false) {
                    return [
                        'ok' => false,
                        'status' => 403,
                        'errorCode' => 'TRUST_RESTRICTION_BLOCKED',
                        'details' => [
                            'restrictionType' => $trust['restriction_type'] ?? 'restrict_new_requests',
                        ],
                    ];
                }

                // Check provider & self-booking FIRST so self-booking yields explicit SELF_REQUEST_FORBIDDEN
                $provider = $conn->selectOne(
                    'SELECT id, user_id, is_published, is_available, service_publication_restricted
                     FROM public.provider_profiles
                     WHERE id = ?::uuid',
                    [$providerId],
                );

                if ($provider === null) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'PROVIDER_UNAVAILABLE'];
                }

                if ((string) $provider->user_id === $actorId) {
                    return ['ok' => false, 'status' => 403, 'errorCode' => 'SELF_REQUEST_FORBIDDEN'];
                }

                if (
                    ! (bool) $provider->is_published
                    || ! (bool) $provider->is_available
                    || (bool) ($provider->service_publication_restricted ?? false)
                ) {
                    return ['ok' => false, 'status' => 422, 'errorCode' => 'PROVIDER_UNAVAILABLE'];
                }

                $service = $conn->selectOne(
                    'SELECT id, provider_id, status, is_active, delivery_type
                     FROM public.services
                     WHERE id = ?::uuid',
                    [$serviceId],
                );

                if (
                    $service === null
                    || (string) $service->provider_id !== $providerId
                    || ! (bool) $service->is_active
                    || (string) $service->status !== 'published'
                ) {
                    return ['ok' => false, 'status' => 422, 'errorCode' => 'SERVICE_UNAVAILABLE'];
                }

                $serviceDelivery = (string) $service->delivery_type;
                if ($serviceDelivery === 'remote' && $deliveryType !== 'remote') {
                    return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_DELIVERY_TYPE'];
                }
                if ($serviceDelivery === 'in_person' && $deliveryType !== 'in_person') {
                    return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_DELIVERY_TYPE'];
                }

                $inserted = $conn->selectOne(
                    'INSERT INTO public.service_requests (
                        customer_id, provider_id, service_id, description, location, delivery_type, status
                    ) VALUES (
                        ?::uuid, ?::uuid, ?::uuid, ?, ?, ?, \'pending\'
                    ) RETURNING *',
                    [
                        $actorId,
                        $providerId,
                        $serviceId,
                        $description,
                        $location,
                        $deliveryType,
                    ],
                );

                if ($inserted === null) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'CREATE_FAILED'];
                }

                $newId = (string) $inserted->id;
                $chatOpen = (bool) $conn->scalar(
                    'SELECT (public.is_open_order_chat_status(?) AND public.is_active_request_chat_participant(?::uuid))',
                    [(string) $inserted->status, $newId],
                );

                $enrichedList = $this->enrichRequestRows($conn, [$inserted], $actorId, false);
                $requestPayload = $enrichedList[0] ?? null;

                return [
                    'ok' => true,
                    'status' => 201,
                    'id' => $newId,
                    'request' => $requestPayload,
                    'chatContext' => [
                        'requestId' => $newId,
                        'isOpen' => $chatOpen,
                        'unreadCount' => 0,
                    ],
                ];
            });
        } catch (Throwable $e) {
            return $this->mapCreateRequestException($e);
        }
    }

    /**
     * Fetches full single-request details including privacy-safe counterpart profile (`F-036`),
     * immutable status history, payment coordination, allowed explicit actions, and chat context.
     *
     * @return array<string, mixed>
     */
    public function getRequestDetail(string $actorId, string $requestId, ?string $expectedRole = null): array
    {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($actorId, $requestId, $expectedRole): array {
            $row = $conn->selectOne(
                'SELECT * FROM public.service_requests WHERE id = ?::uuid',
                [$requestId],
            );

            if ($row === null) {
                return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
            }

            $isCustomer = (string) $row->customer_id === $actorId;
            $providerUserId = $conn->scalar(
                'SELECT user_id FROM public.provider_profiles WHERE id = ?::uuid',
                [(string) $row->provider_id],
            );
            $isProvider = is_string($providerUserId) && $providerUserId === $actorId;

            $isStaff = false;
            if (! $isCustomer && ! $isProvider) {
                $isStaff = (bool) $conn->scalar(
                    'SELECT (public.can_read_admin_requests() OR public.can_read_admin_payments())',
                );
            }

            if (! $isCustomer && ! $isProvider && ! $isStaff) {
                return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
            }

            if ($expectedRole === 'customer' && ! $isCustomer) {
                return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
            }
            if ($expectedRole === 'provider' && ! $isProvider) {
                return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
            }

            $viewerRole = $isCustomer ? 'customer' : ($isProvider ? 'provider' : 'admin');
            $enrichedList = $this->enrichRequestRows($conn, [$row], $actorId, $isCustomer || $isProvider);
            $request = $enrichedList[0];

            // Privacy-safe counterpart profile projection strictly via `public.get_request_counterpart_profile` (`F-036`)
            $counterpart = null;
            if ($isCustomer || $isProvider) {
                $cpRow = $conn->selectOne(
                    'SELECT user_id, counterpart_role, full_name, avatar_url, city, area,
                            phone, contact_email, is_phone_visible, is_email_visible
                     FROM public.get_request_counterpart_profile(?::uuid)',
                    [$requestId],
                );
                if ($cpRow !== null) {
                    $counterpart = [
                        'userId' => (string) $cpRow->user_id,
                        'role' => (string) $cpRow->counterpart_role,
                        'fullName' => $cpRow->full_name !== null ? (string) $cpRow->full_name : null,
                        'avatarUrl' => $cpRow->avatar_url !== null ? (string) $cpRow->avatar_url : null,
                        'city' => $cpRow->city !== null ? (string) $cpRow->city : null,
                        'area' => $cpRow->area !== null ? (string) $cpRow->area : null,
                        'phone' => $cpRow->phone !== null ? (string) $cpRow->phone : null,
                        'contactEmail' => $cpRow->contact_email !== null ? (string) $cpRow->contact_email : null,
                        'isPhoneVisible' => (bool) $cpRow->is_phone_visible,
                        'isEmailVisible' => (bool) $cpRow->is_email_visible,
                    ];
                }
            }

            $history = $this->fetchStatusHistory($conn, $requestId, (string) $row->customer_id);
            $paymentCoordination = $this->payments->buildCoordinationForOpenConnection($conn, $actorId, $requestId);
            $deliveriesData = $this->deliveries->buildDeliveriesForOpenConnection($conn, $actorId, $requestId);
            $deadlineData = $this->deadlines->buildDeadlineSnapshotForOpenConnection($conn, $actorId, $requestId);
            $disputesData = $this->disputes->buildDisputesForOpenConnection($conn, $actorId, $requestId, $isStaff);
            // Strictly 2-party ephemeral chat (`F-039`, `T-SEC-21`): NEVER loaded for admin viewers
            $chatData = ($isCustomer || $isProvider)
                ? $this->chat->buildInitialDataForOpenConnection($conn, $actorId, $requestId)
                : null;
            $review = $this->fetchReview($conn, $requestId);

            $canStartExecution = is_array($paymentCoordination)
                ? (bool) ($paymentCoordination['paymentGate']['canStartExecution'] ?? false)
                : false;

            $allowedActions = $this->computeAllowedActions(
                $this->normalizeStatus((string) $row->status),
                $viewerRole,
                $canStartExecution,
            );

            $chatOpen = ($isCustomer || $isProvider) && (bool) $conn->scalar(
                'SELECT public.is_open_order_chat_status(?)',
                [(string) $row->status],
            );

            $request['status_history'] = $history;
            $request['payment_coordination'] = $paymentCoordination;
            $request['deliveries_data'] = $deliveriesData;
            $request['disputes_data'] = $disputesData;
            $request['deadline_data'] = $deadlineData;
            $request['chat_data'] = $chatData;
            $request['payment_status'] = is_array($paymentCoordination)
                ? (string) $paymentCoordination['overallPaymentStatus']
                : ($request['payment_status'] ?? 'not_uploaded');
            $request['review'] = $review;

            return [
                'ok' => true,
                'status' => 200,
                'viewerRole' => $viewerRole,
                'request' => $request,
                'counterpart' => $counterpart,
                'allowedActions' => $allowedActions,
                'chatContext' => [
                    'requestId' => $requestId,
                    'isOpen' => $chatOpen,
                    'unreadCount' => (int) ($request['unread_chat_count'] ?? 0),
                ],
            ];
        });
    }

    /**
     * Performs an explicit, role-scoped order lifecycle transition (`accept`, `reject`, `cancel`, `start_execution`).
     * Never accepts blanket client-set `status`. Delivery-dependent transitions remain explicitly closed until R06.
     *
     * @return array<string, mixed>
     */
    public function transitionRequest(
        string $actorId,
        string $requestId,
        ?string $action,
        bool $rawStatusSubmitted = false,
    ): array {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $cleanAction = strtolower(trim((string) $action));
        if ($cleanAction === '' || $rawStatusSubmitted) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'EXPLICIT_ACTION_REQUIRED'];
        }

        if (in_array($cleanAction, ['deliver', 'request_revision'], true)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'DELIVERY_TRANSITIONS_NOT_AVAILABLE'];
        }

        if ($cleanAction === 'complete') {
            return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($actorId, $requestId): array {
                $row = $conn->selectOne(
                    'SELECT id, customer_id, provider_id FROM public.service_requests WHERE id = ?::uuid',
                    [$requestId],
                );
                if ($row === null) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
                }
                $providerUserId = $conn->scalar(
                    'SELECT user_id FROM public.provider_profiles WHERE id = ?::uuid',
                    [(string) $row->provider_id],
                );
                if (is_string($providerUserId) && $providerUserId === $actorId) {
                    return ['ok' => false, 'status' => 403, 'errorCode' => 'PROVIDER_CANNOT_COMPLETE_ORDER'];
                }
                if ((string) $row->customer_id === $actorId) {
                    return ['ok' => false, 'status' => 422, 'errorCode' => 'DELIVERY_TRANSITIONS_NOT_AVAILABLE'];
                }

                return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
            });
        }

        if (! in_array($cleanAction, ['accept', 'reject', 'cancel', 'start_execution'], true)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'INVALID_ACTION'];
        }

        try {
            $result = ActorContext::runAs($actorId, function (ConnectionInterface $conn) use ($actorId, $requestId, $cleanAction): array {
                // Read via SELECT RLS first (since UPDATE RLS only allows `status = 'pending'`,
                // running `FOR UPDATE` directly on post-acceptance rows would hide them under RLS!).
                $req = $conn->selectOne(
                    'SELECT * FROM public.service_requests WHERE id = ?::uuid',
                    [$requestId],
                );

                if ($req === null) {
                    return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
                }

                $isCustomer = (string) $req->customer_id === $actorId;
                $provider = $conn->selectOne(
                    'SELECT id, user_id, is_published, is_available, service_publication_restricted
                     FROM public.provider_profiles
                     WHERE id = ?::uuid',
                    [(string) $req->provider_id],
                );
                $isProvider = $provider !== null && (string) $provider->user_id === $actorId;

                $currentStatus = $this->normalizeStatus((string) $req->status);
                if (in_array($currentStatus, self::TERMINAL_STATUSES, true)) {
                    return ['ok' => false, 'status' => 409, 'errorCode' => 'TERMINAL_STATUS_LOCKED'];
                }

                if ($cleanAction === 'cancel') {
                    if (! $isCustomer) {
                        return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
                    }
                    if ($currentStatus !== 'pending') {
                        return ['ok' => false, 'status' => 409, 'errorCode' => 'INVALID_STATUS_TRANSITION'];
                    }

                    $affected = $conn->update(
                        "UPDATE public.service_requests SET status = 'cancelled' WHERE id = ?::uuid AND status = 'pending'",
                        [$requestId],
                    );
                    if ($affected !== 1) {
                        return ['ok' => false, 'status' => 409, 'errorCode' => 'INVALID_STATUS_TRANSITION'];
                    }

                    return [
                        'ok' => true,
                        'status' => 200,
                        'requestId' => $requestId,
                        'previousStatus' => 'pending',
                        'newStatus' => 'cancelled',
                        '_chatClosed' => true,
                        '_chatPurged' => ! (bool) ($req->has_active_dispute ?? false) && ! (bool) ($req->evidence_preservation_hold ?? false),
                        '_notifyUserId' => $provider !== null ? (string) $provider->user_id : null,
                    ];
                }

                // All other R05 actions strictly require the assigned provider
                if (! $isProvider || $provider === null) {
                    return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
                }

                if ($cleanAction === 'reject') {
                    if ($currentStatus !== 'pending') {
                        return ['ok' => false, 'status' => 409, 'errorCode' => 'INVALID_STATUS_TRANSITION'];
                    }

                    $affected = $conn->update(
                        "UPDATE public.service_requests SET status = 'rejected' WHERE id = ?::uuid AND status = 'pending'",
                        [$requestId],
                    );
                    if ($affected !== 1) {
                        return ['ok' => false, 'status' => 409, 'errorCode' => 'INVALID_STATUS_TRANSITION'];
                    }

                    return [
                        'ok' => true,
                        'status' => 200,
                        'requestId' => $requestId,
                        'previousStatus' => 'pending',
                        'newStatus' => 'rejected',
                        '_chatClosed' => true,
                        '_chatPurged' => ! (bool) ($req->has_active_dispute ?? false) && ! (bool) ($req->evidence_preservation_hold ?? false),
                        '_notifyUserId' => (string) $req->customer_id,
                    ];
                }

                if ($cleanAction === 'accept') {
                    if ($currentStatus !== 'pending') {
                        return ['ok' => false, 'status' => 409, 'errorCode' => 'INVALID_STATUS_TRANSITION'];
                    }

                    // Lock pending row under UPDATE RLS (`status = 'pending'`) before rechecks + update
                    $lockedPending = $conn->selectOne(
                        "SELECT id FROM public.service_requests WHERE id = ?::uuid AND status = 'pending' FOR UPDATE",
                        [$requestId],
                    );
                    if ($lockedPending === null) {
                        return ['ok' => false, 'status' => 409, 'errorCode' => 'INVALID_STATUS_TRANSITION'];
                    }

                    // Recheck provider availability, publication, admin restrictions, trust, service ownership,
                    // and paid-remote receiving method before acceptance (NEVER auto-completes!).
                    if (
                        ! (bool) $provider->is_published
                        || ! (bool) $provider->is_available
                        || (bool) ($provider->service_publication_restricted ?? false)
                    ) {
                        return ['ok' => false, 'status' => 422, 'errorCode' => 'PROVIDER_UNAVAILABLE'];
                    }

                    $trustRaw = $conn->scalar(
                        "SELECT app_private.evaluate_actor_trust_capability('accept_order')",
                    );
                    $trust = is_string($trustRaw) ? json_decode($trustRaw, true) : null;
                    if (is_array($trust) && ($trust['allowed'] ?? true) === false) {
                        return [
                            'ok' => false,
                            'status' => 403,
                            'errorCode' => 'TRUST_RESTRICTION_BLOCKED',
                            'details' => [
                                'restrictionType' => $trust['restriction_type'] ?? 'restrict_accept_orders',
                            ],
                        ];
                    }

                    $service = $conn->selectOne(
                        'SELECT id, provider_id, status, is_active, price_amount
                         FROM public.services
                         WHERE id = ?::uuid',
                        [(string) $req->service_id],
                    );

                    if (
                        $service === null
                        || (string) $service->provider_id !== (string) $req->provider_id
                        || ! (bool) $service->is_active
                        || (string) $service->status !== 'published'
                    ) {
                        return ['ok' => false, 'status' => 422, 'errorCode' => 'SERVICE_UNAVAILABLE'];
                    }

                    $isPaidService = $service->price_amount === null || (float) $service->price_amount > 0;
                    if ((string) $req->delivery_type === 'remote' && $isPaidService) {
                        if (! $this->providerHasValidActivePaymentMethod($conn, (string) $req->provider_id)) {
                            return ['ok' => false, 'status' => 422, 'errorCode' => 'REMOTE_PAYMENT_METHOD_REQUIRED'];
                        }
                    }

                    $affected = $conn->update(
                        "UPDATE public.service_requests SET status = 'accepted' WHERE id = ?::uuid AND status = 'pending'",
                        [$requestId],
                    );
                    if ($affected !== 1) {
                        return ['ok' => false, 'status' => 409, 'errorCode' => 'INVALID_STATUS_TRANSITION'];
                    }

                    return [
                        'ok' => true,
                        'status' => 200,
                        'requestId' => $requestId,
                        'previousStatus' => 'pending',
                        'newStatus' => 'accepted',
                        '_notifyUserId' => (string) $req->customer_id,
                    ];
                }

                // `start_execution` -> strictly through atomic `public.start_service_request_execution` RPC
                if (! in_array($currentStatus, ['accepted', 'revision_requested'], true)) {
                    return ['ok' => false, 'status' => 409, 'errorCode' => 'INVALID_STATUS_TRANSITION'];
                }

                $rpcRaw = $conn->scalar(
                    'SELECT public.start_service_request_execution(?::uuid)',
                    [$requestId],
                );
                $rpcDecoded = is_string($rpcRaw) ? json_decode($rpcRaw, true) : null;

                return [
                    'ok' => true,
                    'status' => 200,
                    'requestId' => $requestId,
                    'previousStatus' => $currentStatus,
                    'newStatus' => 'in_progress',
                    'paymentGate' => is_array($rpcDecoded) ? ($rpcDecoded['payment_gate'] ?? null) : null,
                    '_notifyUserId' => (string) $req->customer_id,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapTransitionException($e);
        }

        $chatClosed = (bool) ($result['_chatClosed'] ?? false);
        $chatPurged = (bool) ($result['_chatPurged'] ?? false);
        $notifyUserId = $result['_notifyUserId'] ?? null;
        unset($result['_chatClosed'], $result['_chatPurged'], $result['_notifyUserId']);

        if (($result['ok'] ?? false) === true) {
            if ($chatClosed) {
                $this->realtime->orderChatClosed($requestId, (string) ($result['newStatus'] ?? 'cancelled'), $chatPurged);
            }
            if (is_string($notifyUserId)) {
                $this->realtime->notifyRecipientAfterCommit($notifyUserId);
            }
        }

        return $result;
    }

    /**
     * Enriches raw `service_requests` rows with service, provider, customer summaries,
     * independent payment status, and open order chat unread counts.
     *
     * @param  array<int, object>  $rows
     * @return array<int, array<string, mixed>>
     */
    private function enrichRequestRows(
        ConnectionInterface $conn,
        array $rows,
        string $actorId,
        bool $includeCounterpartContact,
    ): array {
        if ($rows === []) {
            return [];
        }

        $serviceIds = [];
        $providerIds = [];
        $customerIds = [];
        $requestIds = [];

        foreach ($rows as $r) {
            $requestIds[] = (string) $r->id;
            $serviceIds[(string) $r->service_id] = true;
            $providerIds[(string) $r->provider_id] = true;
            $customerIds[(string) $r->customer_id] = true;
        }

        $servicesMap = [];
        if ($serviceIds !== []) {
            $ids = array_keys($serviceIds);
            $ph = implode(', ', array_fill(0, count($ids), '?::uuid'));
            $svcRows = $conn->select(
                "SELECT id, slug, title_ar, title_en, pricing_model, price_amount, currency_code, pricing_unit, cover_image_url
                 FROM public.services WHERE id IN ({$ph})",
                $ids,
            );
            foreach ($svcRows as $s) {
                $servicesMap[(string) $s->id] = [
                    'id' => (string) $s->id,
                    'slug' => (string) $s->slug,
                    'title_ar' => (string) $s->title_ar,
                    'title_en' => $s->title_en !== null ? (string) $s->title_en : null,
                    'pricing_model' => (string) $s->pricing_model,
                    'price_amount' => $s->price_amount !== null ? (float) $s->price_amount : null,
                    'currency_code' => (string) ($s->currency_code ?? 'YER'),
                    'pricing_unit' => $s->pricing_unit !== null ? (string) $s->pricing_unit : null,
                    'cover_image_url' => $s->cover_image_url !== null ? (string) $s->cover_image_url : null,
                ];
            }
        }

        $providersMap = [];
        $providerUserIds = [];
        if ($providerIds !== []) {
            $ids = array_keys($providerIds);
            $ph = implode(', ', array_fill(0, count($ids), '?::uuid'));
            $provRows = $conn->select(
                "SELECT id, user_id, slug, display_name, headline_ar, headline_en
                 FROM public.provider_profiles WHERE id IN ({$ph})",
                $ids,
            );
            $ratingRows = $conn->select(
                "SELECT provider_id, ROUND(AVG(rating)::numeric, 2) AS avg_rating, count(*)::integer AS review_count
                 FROM public.reviews
                 WHERE provider_id IN ({$ph})
                   AND is_visible = true
                 GROUP BY provider_id",
                $ids,
            );
            $ratingsMap = [];
            foreach ($ratingRows as $rr) {
                $ratingsMap[(string) $rr->provider_id] = [
                    'rating' => $rr->avg_rating !== null ? (float) $rr->avg_rating : null,
                    'review_count' => (int) ($rr->review_count ?? 0),
                ];
            }
            foreach ($provRows as $p) {
                $providerUserIds[(string) $p->user_id] = true;
                $rStats = $ratingsMap[(string) $p->id] ?? ['rating' => null, 'review_count' => 0];
                $providersMap[(string) $p->id] = [
                    'id' => (string) $p->id,
                    'user_id' => (string) $p->user_id,
                    'slug' => (string) $p->slug,
                    'display_name' => (string) $p->display_name,
                    'headline_ar' => $p->headline_ar !== null ? (string) $p->headline_ar : null,
                    'headline_en' => $p->headline_en !== null ? (string) $p->headline_en : null,
                    'rating' => $rStats['rating'],
                    'review_count' => $rStats['review_count'],
                ];
            }
        }

        $allUserIds = array_keys($customerIds + $providerUserIds);
        $publicProfilesMap = [];
        if ($allUserIds !== []) {
            $ph = implode(', ', array_fill(0, count($allUserIds), '?::uuid'));
            $profRows = $conn->select(
                "SELECT id, full_name, avatar_url, city, area FROM public.public_profiles WHERE id IN ({$ph})",
                $allUserIds,
            );
            foreach ($profRows as $p) {
                $publicProfilesMap[(string) $p->id] = [
                    'id' => (string) $p->id,
                    'full_name' => $p->full_name !== null ? (string) $p->full_name : null,
                    'avatar_url' => $p->avatar_url !== null ? (string) $p->avatar_url : null,
                    'city' => $p->city !== null ? (string) $p->city : null,
                    'area' => $p->area !== null ? (string) $p->area : null,
                ];
            }
        }

        // Batch compute independent payment_status for listed requests
        $receiptPh = implode(', ', array_fill(0, count($requestIds), '?::uuid'));
        $receiptSummaryRows = $conn->select(
            "SELECT request_id,
                    count(*) FILTER (WHERE status = 'confirmed')::integer AS confirmed_cnt,
                    count(*) FILTER (WHERE status = 'pending_review')::integer AS pending_cnt,
                    count(*) FILTER (WHERE status = 'rejected')::integer AS rejected_cnt
             FROM public.payment_receipts
             WHERE request_id IN ({$receiptPh})
             GROUP BY request_id",
            $requestIds,
        );
        $paymentStatusMap = [];
        foreach ($receiptSummaryRows as $rs) {
            if ((int) $rs->pending_cnt > 0) {
                $paymentStatusMap[(string) $rs->request_id] = 'pending_review';
            } elseif ((int) $rs->confirmed_cnt > 0) {
                $paymentStatusMap[(string) $rs->request_id] = 'confirmed';
            } elseif ((int) $rs->rejected_cnt > 0) {
                $paymentStatusMap[(string) $rs->request_id] = 'rejected';
            } else {
                $paymentStatusMap[(string) $rs->request_id] = 'not_uploaded';
            }
        }

        // Batch unread chat counts via audited participant-bound RPC
        $unreadMap = [];
        $uuidArrayLiteral = '{'.implode(',', $requestIds).'}';
        $unreadRows = $conn->select(
            'SELECT request_id, unread_count FROM public.get_order_chat_unread_counts(?::uuid[])',
            [$uuidArrayLiteral],
        );
        foreach ($unreadRows as $u) {
            $unreadMap[(string) $u->request_id] = (int) $u->unread_count;
        }

        $result = [];
        foreach ($rows as $r) {
            $reqId = (string) $r->id;
            $provMeta = $providersMap[(string) $r->provider_id] ?? null;
            $provUserId = $provMeta['user_id'] ?? null;
            $provAvatar = $provUserId !== null ? ($publicProfilesMap[$provUserId]['avatar_url'] ?? null) : null;
            $custPublic = $publicProfilesMap[(string) $r->customer_id] ?? [
                'id' => (string) $r->customer_id,
                'full_name' => null,
                'avatar_url' => null,
                'city' => null,
                'area' => null,
            ];

            $providerSummary = $provMeta !== null ? [
                'id' => $provMeta['id'],
                'slug' => $provMeta['slug'],
                'display_name' => $provMeta['display_name'],
                'avatar_url' => $provAvatar,
                'headline_ar' => $provMeta['headline_ar'],
                'headline_en' => $provMeta['headline_en'],
                'rating' => $provMeta['rating'],
                'review_count' => $provMeta['review_count'],
            ] : null;

            $customerSummary = $custPublic;

            // Attach privacy-safe contact projection ONLY on detail requests via `get_request_counterpart_profile`
            if ($includeCounterpartContact) {
                $cp = $conn->selectOne(
                    'SELECT counterpart_role, full_name, avatar_url, city, area,
                            phone, contact_email, is_phone_visible, is_email_visible
                     FROM public.get_request_counterpart_profile(?::uuid)',
                    [$reqId],
                );
                if ($cp !== null) {
                    if ((string) $cp->counterpart_role === 'provider' && $providerSummary !== null) {
                        $providerSummary['phone'] = $cp->phone !== null ? (string) $cp->phone : null;
                        $providerSummary['contact_email'] = $cp->contact_email !== null ? (string) $cp->contact_email : null;
                        $providerSummary['is_phone_visible'] = (bool) $cp->is_phone_visible;
                        $providerSummary['is_email_visible'] = (bool) $cp->is_email_visible;
                    } elseif ((string) $cp->counterpart_role === 'customer') {
                        $customerSummary['full_name'] = $cp->full_name !== null ? (string) $cp->full_name : $customerSummary['full_name'];
                        $customerSummary['avatar_url'] = $cp->avatar_url !== null ? (string) $cp->avatar_url : $customerSummary['avatar_url'];
                        $customerSummary['city'] = $cp->city !== null ? (string) $cp->city : $customerSummary['city'];
                        $customerSummary['area'] = $cp->area !== null ? (string) $cp->area : $customerSummary['area'];
                        $customerSummary['phone'] = $cp->phone !== null ? (string) $cp->phone : null;
                        $customerSummary['contact_email'] = $cp->contact_email !== null ? (string) $cp->contact_email : null;
                        $customerSummary['is_phone_visible'] = (bool) $cp->is_phone_visible;
                        $customerSummary['is_email_visible'] = (bool) $cp->is_email_visible;
                    }
                }
            }

            $agreedMinor = PaymentGateCalculator::toMinorUnits($r->agreed_amount ?? null);
            $upfrontMinor = PaymentGateCalculator::toMinorUnits($r->upfront_required_amount ?? 0) ?? 0;

            $result[] = [
                'id' => $reqId,
                'customer_id' => (string) $r->customer_id,
                'provider_id' => (string) $r->provider_id,
                'service_id' => (string) $r->service_id,
                'description' => (string) $r->description,
                'location' => (string) $r->delivery_type === 'remote'
                    ? null
                    : ($r->location !== null ? (string) $r->location : null),
                'delivery_type' => (string) $r->delivery_type,
                'status' => $this->normalizeStatus((string) $r->status),
                'created_at' => (string) $r->created_at,
                'updated_at' => (string) $r->updated_at,
                'agreed_amount' => $agreedMinor !== null ? PaymentGateCalculator::fromMinorUnits($agreedMinor) : null,
                'agreed_currency' => (string) ($r->agreed_currency ?? 'YER'),
                'payment_timing' => (string) ($r->payment_timing ?? 'agreed_with_provider'),
                'upfront_required_amount' => PaymentGateCalculator::fromMinorUnits($upfrontMinor),
                'agreement_status' => (string) ($r->agreement_status ?? 'not_set'),
                'agreement_version' => (int) ($r->agreement_version ?? 0),
                'agreement_is_free' => (bool) ($r->agreement_is_free ?? false),
                'agreement_approved_at' => $r->agreement_approved_at !== null ? (string) $r->agreement_approved_at : null,
                'completed_at' => $r->completed_at !== null ? (string) $r->completed_at : null,
                'completed_by' => $r->completed_by !== null ? (string) $r->completed_by : null,
                'current_delivery_id' => $r->current_delivery_id !== null ? (string) $r->current_delivery_id : null,
                'has_active_dispute' => (bool) ($r->has_active_dispute ?? false),
                'evidence_preservation_hold' => (bool) ($r->evidence_preservation_hold ?? false),
                'active_dispute_id' => $r->active_dispute_id !== null ? (string) $r->active_dispute_id : null,
                'service' => $servicesMap[(string) $r->service_id] ?? null,
                'provider' => $providerSummary,
                'customer' => $customerSummary,
                'payment_status' => $paymentStatusMap[$reqId] ?? 'not_uploaded',
                'unread_chat_count' => $unreadMap[$reqId] ?? 0,
            ];
        }

        return $result;
    }

    /**
     * @return array<int, array<string, mixed>>
     */
    private function fetchStatusHistory(ConnectionInterface $conn, string $requestId, string $customerId): array
    {
        $rows = $conn->select(
            'SELECT id, request_id, previous_status, new_status, changed_by,
                    actor_type, reason_code, reason, metadata, created_at
             FROM public.request_status_history
             WHERE request_id = ?::uuid
             ORDER BY created_at ASC',
            [$requestId],
        );

        $actorIds = [];
        foreach ($rows as $row) {
            if ($row->changed_by !== null) {
                $actorIds[(string) $row->changed_by] = true;
            }
        }

        $actorMap = [];
        if ($actorIds !== []) {
            $ids = array_keys($actorIds);
            $ph = implode(', ', array_fill(0, count($ids), '?::uuid'));
            $profiles = $conn->select(
                "SELECT id, full_name, avatar_url FROM public.public_profiles WHERE id IN ({$ph})",
                $ids,
            );
            foreach ($profiles as $p) {
                $actorMap[(string) $p->id] = [
                    'full_name' => $p->full_name !== null ? (string) $p->full_name : null,
                    'avatar_url' => $p->avatar_url !== null ? (string) $p->avatar_url : null,
                ];
            }
        }

        return array_map(function (object $row) use ($actorMap, $customerId): array {
            $changedBy = $row->changed_by !== null ? (string) $row->changed_by : null;
            $actorType = $row->actor_type !== null
                ? (string) $row->actor_type
                : ($changedBy === null ? 'system' : ($changedBy === $customerId ? 'customer' : 'provider'));
            $meta = is_string($row->metadata) ? json_decode($row->metadata, true) : (is_array($row->metadata) ? $row->metadata : null);

            return [
                'id' => (string) $row->id,
                'request_id' => (string) $row->request_id,
                'previous_status' => $row->previous_status !== null ? $this->normalizeStatus((string) $row->previous_status) : null,
                'new_status' => $this->normalizeStatus((string) $row->new_status),
                'changed_by' => $changedBy,
                'actor_type' => $actorType,
                'reason_code' => $row->reason_code !== null ? (string) $row->reason_code : null,
                'reason' => $row->reason !== null ? (string) $row->reason : null,
                'metadata' => $meta,
                'created_at' => (string) $row->created_at,
                'actor' => $changedBy !== null ? [
                    'id' => $changedBy,
                    'full_name' => $actorMap[$changedBy]['full_name'] ?? null,
                    'avatar_url' => $actorMap[$changedBy]['avatar_url'] ?? null,
                    'role' => $actorType,
                ] : [
                    'id' => null,
                    'full_name' => null,
                    'avatar_url' => null,
                    'role' => 'system',
                ],
            ];
        }, $rows);
    }

    /**
     * @return array<string, mixed>|null
     */
    private function fetchReview(ConnectionInterface $conn, string $requestId): ?array
    {
        $row = $conn->selectOne(
            'SELECT id, service_request_id, customer_id, provider_id, rating, comment,
                    is_visible, created_at, updated_at
             FROM public.reviews
             WHERE service_request_id = ?::uuid
             LIMIT 1',
            [$requestId],
        );

        if ($row === null) {
            return null;
        }

        return [
            'id' => (string) $row->id,
            'service_request_id' => (string) $row->service_request_id,
            'customer_id' => (string) $row->customer_id,
            'provider_id' => (string) $row->provider_id,
            'rating' => (int) $row->rating,
            'comment' => $row->comment !== null ? (string) $row->comment : null,
            'is_visible' => (bool) $row->is_visible,
            'created_at' => (string) $row->created_at,
            'updated_at' => (string) $row->updated_at,
        ];
    }

    /**
     * Computes strictly allowed R05 explicit actions for the current viewer.
     * Delivery actions (`deliver`, `request_revision`, `complete`) stay closed until R06.
     *
     * @return array<int, string>
     */
    private function computeAllowedActions(string $status, string $viewerRole, bool $canStartExecution): array
    {
        if ($viewerRole === 'customer') {
            if ($status === 'pending') {
                return ['cancel'];
            }
            if ($status === 'delivered') {
                return ['request_revision', 'confirm_complete'];
            }

            return [];
        }

        if ($viewerRole === 'provider') {
            if ($status === 'pending') {
                return ['accept', 'reject'];
            }
            if ($status === 'accepted' && $canStartExecution) {
                return ['start_execution'];
            }
            if ($status === 'in_progress') {
                return ['deliver'];
            }
            if ($status === 'revision_requested') {
                return ['start_execution'];
            }
        }

        return [];
    }

    private function providerHasValidActivePaymentMethod(ConnectionInterface $conn, string $providerId): bool
    {
        $methods = $conn->select(
            'SELECT method_type, provider_name, beneficiary_name, account_identifier, is_active
             FROM public.provider_payment_methods
             WHERE provider_id = ?::uuid
               AND is_active = true',
            [$providerId],
        );

        return PaymentMethodValidator::countValidActiveMethods($methods) >= 1;
    }

    /**
     * @return array<string, mixed>
     */
    private function mapCreateRequestException(Throwable $e): array
    {
        $msg = $e->getMessage();

        if (preg_match('/DUPLICATE_ACTIVE_REQUEST:([0-9a-f-]{36})/i', $msg, $m) === 1) {
            return [
                'ok' => false,
                'status' => 409,
                'errorCode' => 'ACTIVE_REQUEST_EXISTS',
                'existingRequestId' => $m[1],
            ];
        }
        if (str_contains($msg, 'DUPLICATE_ACTIVE_REQUEST')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'ACTIVE_REQUEST_EXISTS'];
        }
        if (str_contains($msg, 'SELF_ORDER_FORBIDDEN') || str_contains($msg, 'submit service requests to themselves')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'SELF_REQUEST_FORBIDDEN'];
        }
        if (str_contains($msg, 'TRUST_RESTRICTION_BLOCKED')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'TRUST_RESTRICTION_BLOCKED'];
        }
        if (str_contains($msg, 'LOCATION_REQUIRED_FOR_ONSITE')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'LOCATION_REQUIRED'];
        }
        if (str_contains($msg, 'SERVICE_UNAVAILABLE') || str_contains($msg, 'suspended provider')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'SERVICE_UNAVAILABLE'];
        }
        if (str_contains($msg, 'Suspended or deactivated accounts')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'ACCOUNT_SUSPENDED'];
        }

        return ['ok' => false, 'status' => 422, 'errorCode' => 'CREATE_FAILED'];
    }

    /**
     * @return array<string, mixed>
     */
    private function mapTransitionException(Throwable $e): array
    {
        $msg = $e->getMessage();

        if (preg_match('/PAYMENT_GATE_BLOCKED:([a-z0-9_]+)/i', $msg, $m) === 1) {
            return [
                'ok' => false,
                'status' => 422,
                'errorCode' => 'PAYMENT_GATE_BLOCKED',
                'details' => ['blockReason' => $m[1]],
            ];
        }
        if (str_contains($msg, 'PAYMENT_GATE_BLOCKED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'PAYMENT_GATE_BLOCKED'];
        }
        if (str_contains($msg, 'REMOTE_PAYMENT_METHOD_REQUIRED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'REMOTE_PAYMENT_METHOD_REQUIRED'];
        }
        if (str_contains($msg, 'TRUST_RESTRICTION_BLOCKED')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'TRUST_RESTRICTION_BLOCKED'];
        }
        if (str_contains($msg, 'DIRECT_COMPLETION_FORBIDDEN')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'PROVIDER_CANNOT_COMPLETE_ORDER'];
        }
        if (str_contains($msg, 'ACTIVE_DISPUTE')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'ACTIVE_DISPUTE_BLOCKED'];
        }
        if (str_contains($msg, 'TERMINAL_STATUS_LOCKED')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'TERMINAL_STATUS_LOCKED'];
        }
        if (str_contains($msg, 'INVALID_STATUS_TRANSITION')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'INVALID_STATUS_TRANSITION'];
        }
        if (str_contains($msg, 'FORBIDDEN') || str_contains($msg, 'RPC_REQUIRED')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
        }
        if (str_contains($msg, 'NOT_FOUND')) {
            return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
        }

        return ['ok' => false, 'status' => 422, 'errorCode' => 'TRANSITION_FAILED'];
    }

    private function normalizeStatus(string $status): string
    {
        if ($status === 'declined') {
            return 'rejected';
        }

        return in_array($status, self::ALL_STATUSES, true) ? $status : 'pending';
    }

    /**
     * @return array<string, int>
     */
    private function zeroStatusCounts(): array
    {
        return [
            'all' => 0,
            'pending' => 0,
            'accepted' => 0,
            'in_progress' => 0,
            'delivered' => 0,
            'revision_requested' => 0,
            'completed' => 0,
            'rejected' => 0,
            'cancelled' => 0,
        ];
    }

    private function isUuid(string $value): bool
    {
        return preg_match(self::UUID_REGEX, trim($value)) === 1;
    }
}
