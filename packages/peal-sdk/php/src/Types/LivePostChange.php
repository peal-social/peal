<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A change asked of a post that is live on one channel: `unpublish` deletes every part of it from the platform, the last part of a thread first; `edit` replaces the text of one part. It never holds an edit's text.
 */
class LivePostChange extends JsonSerializableType
{
    /**
     * @var ?bool $alreadyGone True when the platform no longer had a part, as when it was deleted there before. Left out until a part was found so.
     */
    #[JsonProperty('alreadyGone')]
    public ?bool $alreadyGone;

    /**
     * @var ?string $code Why it failed: `unavailable`, `rateLimited`, `channelUnavailable`, or the platform's own code, such as `postGone` when the platform no longer has the post. Null unless its status is `failed`.
     */
    #[JsonProperty('code')]
    public ?string $code;

    /**
     * @var ?DateTime $finishedAt When it ended, done or failed, in UTC (ISO 8601). Null while it is pending.
     */
    #[JsonProperty('finishedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $finishedAt;

    /**
     * @var string $id The change's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var value-of<LivePostChangeKind> $kind What the change does.
     */
    #[JsonProperty('kind')]
    public string $kind;

    /**
     * @var int $partsLeft How many parts are still to delete, or to edit: 0 once done. An edit has 1 until it is done.
     */
    #[JsonProperty('partsLeft')]
    public int $partsLeft;

    /**
     * @var string $postId The post's id.
     */
    #[JsonProperty('postId')]
    public string $postId;

    /**
     * @var DateTime $requestedAt When the change was asked for, in UTC (ISO 8601).
     */
    #[JsonProperty('requestedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $requestedAt;

    /**
     * @var value-of<LivePostChangeStatus> $status Where the change stands.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @var string $targetId The id of the post's target on the channel it changes.
     */
    #[JsonProperty('targetId')]
    public string $targetId;

    /**
     * @param array{
     *   id: string,
     *   kind: value-of<LivePostChangeKind>,
     *   partsLeft: int,
     *   postId: string,
     *   requestedAt: DateTime,
     *   status: value-of<LivePostChangeStatus>,
     *   targetId: string,
     *   alreadyGone?: ?bool,
     *   code?: ?string,
     *   finishedAt?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->alreadyGone = $values['alreadyGone'] ?? null;
        $this->code = $values['code'] ?? null;
        $this->finishedAt = $values['finishedAt'] ?? null;
        $this->id = $values['id'];
        $this->kind = $values['kind'];
        $this->partsLeft = $values['partsLeft'];
        $this->postId = $values['postId'];
        $this->requestedAt = $values['requestedAt'];
        $this->status = $values['status'];
        $this->targetId = $values['targetId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
