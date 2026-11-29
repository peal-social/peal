<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Whether the workspace composes slide videos, with the service it chose for `composition` and its own key, and how many it may still ask for today.
 */
class AssistantSlideshowsStatus extends JsonSerializableType
{
    /**
     * @var bool $available Whether slide videos can be composed: a service is chosen for `composition` and its key can be read. Clients hide them otherwise. It stays true without a payment method, when `paymentMethodRequired` says a request would be refused.
     */
    #[JsonProperty('available')]
    public bool $available;

    /**
     * @var int $dailyLimit How many the workspace may ask for each UTC day.
     */
    #[JsonProperty('dailyLimit')]
    public int $dailyLimit;

    /**
     * @var bool $paymentMethodRequired On a server that bills, whether the billing account needs a payment method first (CompositionNeedsPayment), so clients offer the upgrade instead. False elsewhere.
     */
    #[JsonProperty('paymentMethodRequired')]
    public bool $paymentMethodRequired;

    /**
     * @var ?value-of<AiProvider> $provider The service chosen for `composition`, or null when none is.
     */
    #[JsonProperty('provider')]
    public ?string $provider;

    /**
     * @var int $remaining How many the workspace may still ask for today. Midnight UTC starts the count again.
     */
    #[JsonProperty('remaining')]
    public int $remaining;

    /**
     * @var bool $sandbox Whether the chosen service's connection is its sandbox, which watermarks every video.
     */
    #[JsonProperty('sandbox')]
    public bool $sandbox;

    /**
     * @param array{
     *   available: bool,
     *   dailyLimit: int,
     *   paymentMethodRequired: bool,
     *   remaining: int,
     *   sandbox: bool,
     *   provider?: ?value-of<AiProvider>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->available = $values['available'];
        $this->dailyLimit = $values['dailyLimit'];
        $this->paymentMethodRequired = $values['paymentMethodRequired'];
        $this->provider = $values['provider'] ?? null;
        $this->remaining = $values['remaining'];
        $this->sandbox = $values['sandbox'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
