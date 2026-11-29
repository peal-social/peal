<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * An item a feed read, and what became of it. Peal does not keep what an item says.
 */
class FeedItem extends JsonSerializableType
{
    /**
     * @var string $digest The SHA-256 of the item's identity, in lowercase hex, which tells it apart from the feed's other items.
     */
    #[JsonProperty('digest')]
    public string $digest;

    /**
     * @var ?DateTime $itemAt The date the item gave, in UTC (ISO 8601); null when it gave none.
     */
    #[JsonProperty('itemAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $itemAt;

    /**
     * @var value-of<FeedItemOutcome> $outcome What became of the item.
     */
    #[JsonProperty('outcome')]
    public string $outcome;

    /**
     * @var ?value-of<FeedPictureSkip> $pictureSkipped Why its picture was not attached, for a feed that attaches pictures; null otherwise.
     */
    #[JsonProperty('pictureSkipped')]
    public ?string $pictureSkipped;

    /**
     * @var ?string $postId The id of the draft or post made from it; null when none was made.
     */
    #[JsonProperty('postId')]
    public ?string $postId;

    /**
     * @var ?value-of<FeedItemReason> $reason Why it was skipped or held back; null for the other outcomes.
     */
    #[JsonProperty('reason')]
    public ?string $reason;

    /**
     * @var DateTime $seenAt When Peal first read the item, in UTC (ISO 8601).
     */
    #[JsonProperty('seenAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $seenAt;

    /**
     * @param array{
     *   digest: string,
     *   outcome: value-of<FeedItemOutcome>,
     *   seenAt: DateTime,
     *   itemAt?: ?DateTime,
     *   pictureSkipped?: ?value-of<FeedPictureSkip>,
     *   postId?: ?string,
     *   reason?: ?value-of<FeedItemReason>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->digest = $values['digest'];
        $this->itemAt = $values['itemAt'] ?? null;
        $this->outcome = $values['outcome'];
        $this->pictureSkipped = $values['pictureSkipped'] ?? null;
        $this->postId = $values['postId'] ?? null;
        $this->reason = $values['reason'] ?? null;
        $this->seenAt = $values['seenAt'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
