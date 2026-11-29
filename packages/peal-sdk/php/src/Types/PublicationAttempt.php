<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * One attempt at publishing a post on one of its channels.
 */
class PublicationAttempt extends JsonSerializableType
{
    /**
     * @var int $attempt The attempt's number in its round, from 1.
     */
    #[JsonProperty('attempt')]
    public int $attempt;

    /**
     * @var DateTime $finishedAt When the attempt ended, in UTC (ISO 8601).
     */
    #[JsonProperty('finishedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $finishedAt;

    /**
     * @var int $part The place of the part it sent, from 0 (the first part).
     */
    #[JsonProperty('part')]
    public int $part;

    /**
     * @var ?string $refusalCode The code behind a refusal, for support and for programs that tell refusals apart more finely than `result`: the platform's own error code as it gave it (`duplicate`, `190`, `quotaExceeded`), or Peal's when Peal refused before calling the platform. Null when the attempt was not refused, or the refusal has no code. Codes are the platforms', and change with them.
     */
    #[JsonProperty('refusalCode')]
    public ?string $refusalCode;

    /**
     * @var value-of<AttemptResult> $result How it ended.
     */
    #[JsonProperty('result')]
    public string $result;

    /**
     * @var ?DateTime $retryAt When Peal tried again, in UTC (ISO 8601). Null when it did not.
     */
    #[JsonProperty('retryAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $retryAt;

    /**
     * @var int $round The round it belongs to: 1, and one more for each repost.
     */
    #[JsonProperty('round')]
    public int $round;

    /**
     * @var DateTime $startedAt When the attempt started, in UTC (ISO 8601).
     */
    #[JsonProperty('startedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $startedAt;

    /**
     * @var string $targetId The id of the target, the post on one channel, it was for.
     */
    #[JsonProperty('targetId')]
    public string $targetId;

    /**
     * @param array{
     *   attempt: int,
     *   finishedAt: DateTime,
     *   part: int,
     *   result: value-of<AttemptResult>,
     *   round: int,
     *   startedAt: DateTime,
     *   targetId: string,
     *   refusalCode?: ?string,
     *   retryAt?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->attempt = $values['attempt'];
        $this->finishedAt = $values['finishedAt'];
        $this->part = $values['part'];
        $this->refusalCode = $values['refusalCode'] ?? null;
        $this->result = $values['result'];
        $this->retryAt = $values['retryAt'] ?? null;
        $this->round = $values['round'];
        $this->startedAt = $values['startedAt'];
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
