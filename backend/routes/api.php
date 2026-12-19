<?php

use App\Http\Controllers\AdminIdentityController;
use App\Http\Controllers\AuthController;
use App\Http\Controllers\BroadcastingAuthController;
use App\Http\Controllers\CatalogController;
use App\Http\Controllers\DashboardController;
use App\Http\Controllers\FavoritesController;
use App\Http\Controllers\IdentityVerificationController;
use App\Http\Controllers\InternalSchedulerController;
use App\Http\Controllers\MarketplaceSearchController;
use App\Http\Controllers\NotificationController;
use App\Http\Controllers\OrderChatController;
use App\Http\Controllers\ProfileController;
use App\Http\Controllers\ProviderPaymentMethodController;
use App\Http\Controllers\ProviderPortfolioController;
use App\Http\Controllers\ProviderProfileController;
use App\Http\Controllers\ProviderServicesController;
use App\Http\Controllers\PublicStorageController;
use App\Http\Controllers\RequestDeadlineController;
use App\Http\Controllers\RequestDeliveryController;
use App\Http\Controllers\RequestDisputeController;
use App\Http\Controllers\RequestPaymentController;
use App\Http\Controllers\ReviewController;
use App\Http\Controllers\SafetyReportController;
use App\Http\Controllers\ServiceRequestController;
use App\Http\Controllers\SystemController;
use App\Http\Controllers\TrustController;
use App\Http\Middleware\RequireActiveSession;
use App\Http\Middleware\RequireCatalogReader;
use App\Http\Middleware\RequireInternalProbeAccess;
use App\Http\Middleware\RequireRecoverySession;
use App\Http\Middleware\ResolveOptionalActiveSession;
use Illuminate\Support\Facades\Route;

Route::prefix('v1')->group(function () {
    // R01 System Probes & UTC Clock
    Route::get('/health/live', [SystemController::class, 'live'])->name('system.live');
    Route::get('/health/ready', [SystemController::class, 'ready'])
        ->middleware([RequireInternalProbeAccess::class, 'throttle:system-probe'])
        ->name('system.ready');
    Route::get('/time', [SystemController::class, 'time'])->name('system.time');

    // R01 + R03 Public Read-Only Catalog (strictly least-privilege dalilak_reader)
    Route::middleware(['throttle:public-catalog', RequireCatalogReader::class])->group(function () {
        Route::get('/public/home', [CatalogController::class, 'home'])->name('public.home');
        Route::get('/public/operations-policy', [CatalogController::class, 'operationsPolicy'])->name('public.operations-policy');
        Route::get('/public/categories', [CatalogController::class, 'categories'])->name('public.categories');
        Route::get('/public/categories/{slug}', [CatalogController::class, 'categoryDetail'])->name('public.categories.show');
        Route::get('/public/locations', [CatalogController::class, 'locations'])->name('public.locations');
        Route::get('/public/providers', [CatalogController::class, 'providers'])->name('public.providers.index');
        Route::get('/public/providers/{id}/contact', [CatalogController::class, 'providerContact'])->name('public.providers.contact');
        Route::get('/public/providers/{id}/reviews', [ReviewController::class, 'publicByProvider'])->name('public.providers.reviews');
        Route::get('/public/services', [CatalogController::class, 'services'])->name('public.services.index');

        // Public detail routes supporting optional authenticated owner/admin preview
        Route::middleware([ResolveOptionalActiveSession::class])->group(function () {
            Route::get('/public/providers/{slug}', [CatalogController::class, 'providerDetail'])->name('public.providers.show');
            Route::get('/public/services/{id}', [CatalogController::class, 'serviceDetail'])->name('public.services.show');
        });
    });

    // R03 Indexed Marketplace Search & Quick-Search (60 req/min/IP)
    Route::get('/search', [MarketplaceSearchController::class, 'index'])
        ->middleware(['throttle:search', RequireCatalogReader::class, ResolveOptionalActiveSession::class])
        ->name('search.index');

    // R03 Strictly User-Private Provider Favorites (zero admin access, RLS-enforced dalilak_app)
    Route::prefix('favorites/providers')->middleware([RequireActiveSession::class])->group(function () {
        Route::get('/', [FavoritesController::class, 'index'])->name('favorites.providers.index');
        Route::put('/{providerId}', [FavoritesController::class, 'store'])
            ->middleware('throttle:favorites')
            ->name('favorites.providers.store');
        Route::delete('/{providerId}', [FavoritesController::class, 'destroy'])
            ->middleware('throttle:favorites')
            ->name('favorites.providers.destroy');
    });

    // R02 Guest Authentication, Registration, OTP, Recovery & Callback Exchange
    Route::prefix('auth')->group(function () {
        Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:auth')->name('auth.login');
        Route::post('/register', [AuthController::class, 'register'])->middleware('throttle:auth')->name('auth.register');
        Route::post('/otp/resend', [AuthController::class, 'resendOtp'])->middleware('throttle:otp')->name('auth.otp.resend');
        Route::post('/otp/verify', [AuthController::class, 'verifyOtp'])->middleware('throttle:otp-verify')->name('auth.otp.verify');
        Route::post('/forgot-password', [AuthController::class, 'forgotPassword'])->middleware('throttle:auth')->name('auth.forgot-password');
        Route::post('/callback/exchange', [AuthController::class, 'callbackExchange'])->middleware('throttle:auth')->name('auth.callback.exchange');

        // Scoped recovery token (`auth:reset-password`) ONLY
        Route::post('/reset-password', [AuthController::class, 'resetPassword'])
            ->middleware(['throttle:auth', RequireRecoverySession::class])
            ->name('auth.reset-password');

        // Active standard session (`auth:session`) ONLY
        Route::middleware([RequireActiveSession::class])->group(function () {
            Route::get('/session', [AuthController::class, 'session'])->name('auth.session');
            Route::post('/change-password', [AuthController::class, 'changePassword'])
                ->middleware('throttle:change-password')
                ->name('auth.change-password');
            Route::post('/logout', [AuthController::class, 'logout'])->name('auth.logout');
        });
    });

    // R02 Authenticated User Personal Profile & Avatar (RLS-enforced dalilak_app)
    Route::prefix('me')->middleware([RequireActiveSession::class])->group(function () {
        Route::get('/profile', [ProfileController::class, 'show'])->name('me.profile.show');
        Route::patch('/profile', [ProfileController::class, 'update'])
            ->middleware('throttle:profile-write')
            ->name('me.profile.update');
        Route::post('/avatar', [ProfileController::class, 'uploadAvatar'])
            ->middleware(['allow-multipart', 'throttle:profile-write'])
            ->name('me.avatar.upload');
        Route::delete('/avatar', [ProfileController::class, 'removeAvatar'])
            ->middleware('throttle:profile-write')
            ->name('me.avatar.remove');
    });

    // R04 Provider Onboarding, Readiness, Qualifications, Services, Portfolio, Payment Methods & KYC
    Route::prefix('provider')->middleware([RequireActiveSession::class])->group(function () {
        Route::get('/workspace', [ProviderProfileController::class, 'workspace'])->name('provider.workspace');
        Route::get('/profile', [ProviderProfileController::class, 'workspace'])->name('provider.profile.show');
        Route::get('/readiness', [ProviderProfileController::class, 'readiness'])->name('provider.readiness');

        Route::put('/profile', [ProviderProfileController::class, 'upsertProfile'])
            ->middleware('throttle:provider-write')
            ->name('provider.profile.upsert');
        Route::post('/profile/draft', [ProviderProfileController::class, 'saveDraft'])
            ->middleware('throttle:provider-write')
            ->name('provider.profile.draft');
        Route::post('/profile/publish', [ProviderProfileController::class, 'publishOnboarding'])
            ->middleware('throttle:provider-write')
            ->name('provider.profile.publish');
        Route::patch('/profile/status', [ProviderProfileController::class, 'toggleStatus'])
            ->middleware('throttle:provider-write')
            ->name('provider.profile.status');
        Route::patch('/profile/availability', [ProviderProfileController::class, 'toggleStatus'])
            ->middleware('throttle:provider-write')
            ->name('provider.profile.availability');
        Route::post('/terms/accept', [ProviderProfileController::class, 'acceptTerms'])
            ->middleware('throttle:provider-write')
            ->name('provider.terms.accept');

        // Qualifications & private supporting documents
        Route::post('/qualifications', [ProviderProfileController::class, 'addQualification'])
            ->middleware(['allow-multipart', 'throttle:provider-write'])
            ->name('provider.qualifications.store');
        Route::delete('/qualifications/{id}', [ProviderProfileController::class, 'deleteQualification'])
            ->middleware('throttle:provider-write')
            ->name('provider.qualifications.destroy');
        Route::match(['GET', 'POST'], '/qualifications/{id}/document-url', [ProviderProfileController::class, 'issueQualificationDocumentUrl'])
            ->middleware('throttle:provider-write')
            ->name('provider.qualifications.document-url');

        // Provider local payment receiving methods
        Route::get('/payment-methods', [ProviderPaymentMethodController::class, 'index'])->name('provider.payment-methods.index');
        Route::match(['POST', 'PUT'], '/payment-methods', [ProviderPaymentMethodController::class, 'upsert'])
            ->middleware('throttle:provider-write')
            ->name('provider.payment-methods.upsert');
        Route::patch('/payment-methods/{id}/active', [ProviderPaymentMethodController::class, 'toggleActive'])
            ->middleware('throttle:provider-write')
            ->name('provider.payment-methods.toggle');
        Route::patch('/payment-methods/{id}', [ProviderPaymentMethodController::class, 'toggleActive'])
            ->middleware('throttle:provider-write')
            ->name('provider.payment-methods.update');
        Route::delete('/payment-methods/{id}', [ProviderPaymentMethodController::class, 'destroy'])
            ->middleware('throttle:provider-write')
            ->name('provider.payment-methods.destroy');

        // Provider services
        Route::get('/services', [ProviderServicesController::class, 'index'])->name('provider.services.index');
        Route::post('/services', [ProviderServicesController::class, 'store'])
            ->middleware(['allow-multipart', 'throttle:provider-write'])
            ->name('provider.services.store');
        Route::match(['PATCH', 'POST'], '/services/{id}', [ProviderServicesController::class, 'update'])
            ->middleware(['allow-multipart', 'throttle:provider-write'])
            ->name('provider.services.update');
        Route::patch('/services/{id}/status', [ProviderServicesController::class, 'updateStatus'])
            ->middleware('throttle:provider-write')
            ->name('provider.services.status');
        Route::delete('/services/{id}', [ProviderServicesController::class, 'destroy'])
            ->middleware('throttle:provider-write')
            ->name('provider.services.destroy');

        // Provider portfolio
        Route::get('/portfolio', [ProviderPortfolioController::class, 'index'])->name('provider.portfolio.index');
        Route::post('/portfolio', [ProviderPortfolioController::class, 'store'])
            ->middleware(['allow-multipart', 'throttle:provider-write'])
            ->name('provider.portfolio.store');
        Route::match(['PATCH', 'POST'], '/portfolio/{id}', [ProviderPortfolioController::class, 'update'])
            ->middleware(['allow-multipart', 'throttle:provider-write'])
            ->name('provider.portfolio.update');
        Route::delete('/portfolio/{id}', [ProviderPortfolioController::class, 'destroy'])
            ->middleware('throttle:provider-write')
            ->name('provider.portfolio.destroy');

        // Provider identity verification (KYC)
        Route::get('/identity', [IdentityVerificationController::class, 'status'])->name('provider.identity.status');
        Route::post('/identity', [IdentityVerificationController::class, 'submit'])
            ->middleware(['allow-multipart', 'throttle:identity-submit'])
            ->name('provider.identity.submit');
    });

    // R04 Short-lived HMAC Signed Private Qualification Document Stream (300s TTL, owner or providers:read)
    Route::get('/storage/provider-documents/{qualificationId}', [PublicStorageController::class, 'serveSignedQualificationDocument'])
        ->middleware('throttle:identity-preview')
        ->name('storage.provider-documents.show');

    // R04 Administrative Identity Verification Review & Audited Raw-Byte Streaming (explicit identity:review RBAC)
    Route::prefix('admin/identity')->middleware([RequireActiveSession::class])->group(function () {
        Route::get('/submissions', [AdminIdentityController::class, 'index'])->name('admin.identity.index');
        Route::get('/submissions/{submissionId}', [AdminIdentityController::class, 'show'])->name('admin.identity.show');
        Route::post('/submissions/{submissionId}/assign', [AdminIdentityController::class, 'assign'])
            ->middleware('throttle:provider-write')
            ->name('admin.identity.assign');
        Route::post('/submissions/{submissionId}/decision', [AdminIdentityController::class, 'decide'])
            ->middleware('throttle:provider-write')
            ->name('admin.identity.decide');
        Route::post('/submissions/{submissionId}/decide', [AdminIdentityController::class, 'decide'])
            ->middleware('throttle:provider-write')
            ->name('admin.identity.decide-alias');
        Route::post('/screening/run', [AdminIdentityController::class, 'runScreening'])
            ->middleware('throttle:provider-write')
            ->name('admin.identity.screening.run');
        Route::get('/submissions/{submissionId}/documents/{documentId}', [AdminIdentityController::class, 'previewDocument'])
            ->middleware('throttle:identity-preview')
            ->name('admin.identity.documents.preview');
    });

    // R04 Internal Cron Screening & Retention Purge Worker (constant-time CRON_SECRET Bearer)
    Route::post('/internal/identity/screening/process', [IdentityVerificationController::class, 'processScreeningCron'])
        ->middleware('throttle:system-probe')
        ->name('internal.identity.screening.process');

    // R05 Service Requests, 8-State Lifecycle, Financial Agreements, Local Transfer Receipts & Audit Trail
    Route::prefix('requests')->middleware([RequireActiveSession::class])->group(function () {
        Route::get('/', [ServiceRequestController::class, 'index'])->name('requests.index');
        Route::get('/init/{serviceId}', [ServiceRequestController::class, 'initData'])->name('requests.init');
        Route::post('/', [ServiceRequestController::class, 'store'])
            ->middleware('throttle:request-write')
            ->name('requests.store');
        Route::get('/{id}', [ServiceRequestController::class, 'show'])->name('requests.show');
        Route::post('/{id}/transition', [ServiceRequestController::class, 'transition'])
            ->middleware('throttle:request-write')
            ->name('requests.transition');

        // Request payment coordination, versioned agreements, private transfer receipts & provider review
        Route::get('/{id}/payments', [RequestPaymentController::class, 'show'])->name('requests.payments.show');
        Route::post('/{id}/payments/agreement/propose', [RequestPaymentController::class, 'proposeAgreement'])
            ->middleware('throttle:request-write')
            ->name('requests.payments.agreement.propose');
        Route::post('/{id}/payments/agreement/approve', [RequestPaymentController::class, 'approveAgreement'])
            ->middleware('throttle:request-write')
            ->name('requests.payments.agreement.approve');
        Route::post('/{id}/payments/receipts', [RequestPaymentController::class, 'uploadReceipt'])
            ->middleware(['allow-multipart', 'throttle:receipt-upload'])
            ->name('requests.payments.receipts.store');
        Route::post('/{id}/payments/receipts/{receiptId}/review', [RequestPaymentController::class, 'reviewReceipt'])
            ->middleware('throttle:request-write')
            ->name('requests.payments.receipts.review');
        Route::get('/{id}/payments/receipts/{receiptId}/file-url', [RequestPaymentController::class, 'receiptFileUrl'])
            ->middleware('throttle:identity-preview')
            ->name('requests.payments.receipts.file-url');

        // R06 Order deliveries, revisions & customer-controlled completion
        Route::get('/{id}/deliveries', [RequestDeliveryController::class, 'index'])
            ->name('requests.deliveries.index');
        Route::post('/{id}/deliveries', [RequestDeliveryController::class, 'store'])
            ->middleware(['allow-multipart', 'throttle:delivery-upload'])
            ->name('requests.deliveries.store');
        Route::get('/{id}/deliveries/files/{fileId}/download-url', [RequestDeliveryController::class, 'downloadUrl'])
            ->middleware('throttle:identity-preview')
            ->name('requests.deliveries.files.download-url');
        Route::post('/{id}/deliveries/request-revision', [RequestDeliveryController::class, 'requestRevision'])
            ->middleware('throttle:request-write')
            ->name('requests.deliveries.request-revision');
        Route::post('/{id}/deliveries/confirm-complete', [RequestDeliveryController::class, 'confirmComplete'])
            ->middleware('throttle:request-write')
            ->name('requests.deliveries.confirm-complete');

        // R06 Transaction stage deadlines & bilateral extensions
        Route::get('/{id}/deadlines', [RequestDeadlineController::class, 'show'])
            ->name('requests.deadlines.show');
        Route::post('/{id}/deadlines/extensions', [RequestDeadlineController::class, 'requestExtension'])
            ->middleware('throttle:request-write')
            ->name('requests.deadlines.extensions.store');
        Route::post('/{id}/deadlines/extensions/{extensionId}/respond', [RequestDeadlineController::class, 'respondExtension'])
            ->middleware('throttle:request-write')
            ->name('requests.deadlines.extensions.respond');

        // R06 Strictly 2-party ephemeral order chat (ZERO admin access)
        Route::get('/{id}/chat/messages', [OrderChatController::class, 'messages'])
            ->name('requests.chat.messages.index');
        Route::post('/{id}/chat/messages', [OrderChatController::class, 'send'])
            ->middleware('throttle:chat-send')
            ->name('requests.chat.messages.store');
        Route::post('/{id}/chat/read', [OrderChatController::class, 'markRead'])
            ->middleware('throttle:request-write')
            ->name('requests.chat.read');

        // R07 Order disputes (strictly separated from confidential safety reports)
        Route::get('/{id}/disputes', [RequestDisputeController::class, 'index'])
            ->name('requests.disputes.index');
        Route::post('/{id}/disputes', [RequestDisputeController::class, 'store'])
            ->middleware('throttle:dispute-write')
            ->name('requests.disputes.store');
    });

    // R06 BFF ID-direct aliases (same strict RLS & role enforcement)
    Route::middleware([RequireActiveSession::class])->group(function () {
        Route::get('/deliveries/files/{fileId}/download-url', [RequestDeliveryController::class, 'downloadUrlById'])
            ->middleware('throttle:identity-preview')
            ->name('deliveries.files.download-url-by-id');
        Route::post('/deadlines/extensions/{extensionId}/respond', [RequestDeadlineController::class, 'respondExtensionById'])
            ->middleware('throttle:request-write')
            ->name('deadlines.extensions.respond-by-id');

        // R06 Batch unread order chat counts
        Route::post('/chat/unread-counts', [OrderChatController::class, 'unreadCounts'])
            ->middleware('throttle:request-write')
            ->name('chat.unread-counts');

        // R06 Realtime private channel auth (Reverb / Echo — strictly 2-party open order or own notifications)
        Route::post('/broadcasting/auth', [BroadcastingAuthController::class, 'authenticate'])
            ->middleware('throttle:broadcast-auth')
            ->name('broadcasting.auth');

        // R06 Verified post-completion reviews
        Route::post('/reviews', [ReviewController::class, 'store'])
            ->middleware('throttle:review-write')
            ->name('reviews.store');
        Route::patch('/reviews/{id}', [ReviewController::class, 'update'])
            ->middleware('throttle:review-write')
            ->name('reviews.update');
        Route::delete('/reviews/{id}', [ReviewController::class, 'destroy'])
            ->middleware('throttle:review-write')
            ->name('reviews.destroy');

        // R06 Recipient-scoped bilingual notifications
        Route::get('/notifications', [NotificationController::class, 'index'])
            ->name('notifications.index');
        Route::post('/notifications/{id}/read', [NotificationController::class, 'markRead'])
            ->middleware('throttle:request-write')
            ->name('notifications.read');
        Route::post('/notifications/read-all', [NotificationController::class, 'markAllRead'])
            ->middleware('throttle:request-write')
            ->name('notifications.read-all');

        // R06 Customer & Provider live dashboard aggregations
        Route::get('/customer/dashboard', [DashboardController::class, 'customer'])
            ->name('customer.dashboard');
        Route::get('/provider/dashboard', [DashboardController::class, 'provider'])
            ->name('provider.dashboard');

        // R07 Dispute responses, private evidence vault, signed download URLs & appeals
        Route::prefix('disputes')->group(function () {
            Route::post('/{id}/responses', [RequestDisputeController::class, 'respond'])
                ->middleware('throttle:dispute-write')
                ->name('disputes.responses.store');
            Route::post('/{id}/evidence', [RequestDisputeController::class, 'uploadEvidence'])
                ->middleware(['allow-multipart', 'throttle:dispute-evidence-upload'])
                ->name('disputes.evidence.store');
            Route::get('/{id}/evidence/{evidenceId}/download-url', [RequestDisputeController::class, 'evidenceDownloadUrl'])
                ->middleware('throttle:identity-preview')
                ->name('disputes.evidence.download-url');
            Route::get('/evidence/{evidenceId}/download-url', [RequestDisputeController::class, 'evidenceDownloadUrlById'])
                ->middleware('throttle:identity-preview')
                ->name('disputes.evidence.download-url-by-id');
            Route::post('/{id}/appeal', [RequestDisputeController::class, 'appeal'])
                ->middleware('throttle:dispute-write')
                ->name('disputes.appeal.store');
        });

        // R07 Confidential general safety reports (strictly independent from order disputes; zero auto-penalties)
        Route::post('/safety-reports', [SafetyReportController::class, 'store'])
            ->middleware('throttle:safety-report')
            ->name('safety-reports.store');

        // R07 User Trust Center, violation appeals & server-side capability evaluation
        Route::prefix('trust')->group(function () {
            Route::get('/me', [TrustController::class, 'me'])
                ->name('trust.me');
            Route::post('/violations/{id}/appeal', [TrustController::class, 'appealViolation'])
                ->middleware('throttle:trust-appeal')
                ->name('trust.violations.appeal');
            Route::get('/capability', [TrustController::class, 'capability'])
                ->name('trust.capability');
        });
    });

    // R07 Internal scheduled job trigger (closed 4-job allowlist; constant-time CRON_SECRET Bearer)
    Route::post('/internal/scheduler/{job}', [InternalSchedulerController::class, 'run'])
        ->middleware('throttle:system-probe')
        ->name('internal.scheduler.run');

    // R05 Receipt-ID BFF aliases (same strict RLS & assigned-provider-only enforcement)
    Route::prefix('payments/receipts')->middleware([RequireActiveSession::class])->group(function () {
        Route::post('/{receiptId}/review', [RequestPaymentController::class, 'reviewReceiptById'])
            ->middleware('throttle:request-write')
            ->name('payments.receipts.review-by-id');
        Route::get('/{receiptId}/file-url', [RequestPaymentController::class, 'receiptFileUrlById'])
            ->middleware('throttle:identity-preview')
            ->name('payments.receipts.file-url-by-id');
    });

    // R05 Short-lived HMAC Signed Private Payment Receipt Stream (300s TTL, participants or payments:read admin)
    Route::get('/storage/payment-receipts/{receiptId}', [PublicStorageController::class, 'serveSignedPaymentReceipt'])
        ->middleware('throttle:identity-preview')
        ->name('storage.payment-receipts.show');

    // R06 Short-lived HMAC Signed Private Delivery File Stream (300s TTL, participants or requests:read/payments:read admin)
    Route::get('/storage/request-deliveries/{fileId}', [PublicStorageController::class, 'serveSignedDeliveryFile'])
        ->middleware('throttle:identity-preview')
        ->name('storage.request-deliveries.show');

    // R07 Short-lived HMAC Signed Private Dispute Evidence Stream (60s TTL, participants or disputes:read admin)
    Route::get('/storage/dispute-evidence/{evidenceId}', [PublicStorageController::class, 'serveSignedDisputeEvidence'])
        ->middleware('throttle:identity-preview')
        ->name('storage.dispute-evidence.show');
});
