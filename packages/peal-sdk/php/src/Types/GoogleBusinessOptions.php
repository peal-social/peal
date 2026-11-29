<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How a post goes out on a Google Business Profile location: its description is the post's text. An `event` or an `offer` needs `title`, `startsAt` and `endsAt`, on the location's own clock; only an `offer` takes `couponCode`, `redeemUrl` and `terms`.
 */
class GoogleBusinessOptions extends JsonSerializableType
{
    /**
     * @var ?value-of<GoogleBusinessCallToAction> $callToAction The button under a standard post or an event. An offer shows Google's own.
     */
    #[JsonProperty('callToAction')]
    public ?string $callToAction;

    /**
     * @var ?string $callToActionUrl The http or https address the button opens. Needed with every button except `call`, which takes none.
     */
    #[JsonProperty('callToActionUrl')]
    public ?string $callToActionUrl;

    /**
     * @var ?string $couponCode An offer's code, usable in store or online.
     */
    #[JsonProperty('couponCode')]
    public ?string $couponCode;

    /**
     * @var ?string $endsAt When an event or an offer ends, after `startsAt`, on the location's own clock, to the minute, as `2026-11-27T18:00`.
     */
    #[JsonProperty('endsAt')]
    public ?string $endsAt;

    /**
     * @var ?value-of<GoogleBusinessPostType> $postType What kind of post goes out. `standard` when left out.
     */
    #[JsonProperty('postType')]
    public ?string $postType;

    /**
     * @var ?string $redeemUrl The http or https address an offer is redeemed at.
     */
    #[JsonProperty('redeemUrl')]
    public ?string $redeemUrl;

    /**
     * @var ?string $startsAt When an event or an offer starts, on the location's own clock, to the minute, as `2026-11-27T09:00`.
     */
    #[JsonProperty('startsAt')]
    public ?string $startsAt;

    /**
     * @var ?string $terms An offer's terms and conditions.
     */
    #[JsonProperty('terms')]
    public ?string $terms;

    /**
     * @var ?string $title An event's or an offer's name, 58 characters at most.
     */
    #[JsonProperty('title')]
    public ?string $title;

    /**
     * @param array{
     *   callToAction?: ?value-of<GoogleBusinessCallToAction>,
     *   callToActionUrl?: ?string,
     *   couponCode?: ?string,
     *   endsAt?: ?string,
     *   postType?: ?value-of<GoogleBusinessPostType>,
     *   redeemUrl?: ?string,
     *   startsAt?: ?string,
     *   terms?: ?string,
     *   title?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->callToAction = $values['callToAction'] ?? null;
        $this->callToActionUrl = $values['callToActionUrl'] ?? null;
        $this->couponCode = $values['couponCode'] ?? null;
        $this->endsAt = $values['endsAt'] ?? null;
        $this->postType = $values['postType'] ?? null;
        $this->redeemUrl = $values['redeemUrl'] ?? null;
        $this->startsAt = $values['startsAt'] ?? null;
        $this->terms = $values['terms'] ?? null;
        $this->title = $values['title'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
