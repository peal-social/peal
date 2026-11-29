<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * The workspace asked for `dailyLimit` voice-overs (`capability` `speech`) or transcripts (`transcription`) today, the most a day allows, whatever each ended with; ask again from `resetsAt`. Nothing was asked.
 */
class AudioAllowanceReachedEncoded extends JsonSerializableType
{
    /**
     * @var ?string $code The error's stable name for programs, in snake case (`post_not_found`). It never changes once published; `_tag` names the same error for clients generated from this contract.
     */
    #[JsonProperty('code')]
    public ?string $code;

    /**
     * @var ?string $message One or two sentences in English for the person reading a log or a terminal. The wording may change, so never parse it.
     */
    #[JsonProperty('message')]
    public ?string $message;

    /**
     * @var ?string $requestId The id of the request, as its `X-Request-Id` header gives it. Quote it when asking for help.
     */
    #[JsonProperty('requestId')]
    public ?string $requestId;

    /**
     * @var value-of<AudioAllowanceReachedEncodedCapability> $capability `speech` for voice-overs, `transcription` for transcripts.
     */
    #[JsonProperty('capability')]
    public string $capability;

    /**
     * @var int $dailyLimit How many voice-overs or transcripts a workspace may ask for each day.
     */
    #[JsonProperty('dailyLimit')]
    public int $dailyLimit;

    /**
     * @var DateTime $resetsAt When the day's count starts again, at midnight UTC (ISO 8601).
     */
    #[JsonProperty('resetsAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $resetsAt;

    /**
     * @param array{
     *   capability: value-of<AudioAllowanceReachedEncodedCapability>,
     *   dailyLimit: int,
     *   resetsAt: DateTime,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->capability = $values['capability'];
        $this->dailyLimit = $values['dailyLimit'];
        $this->resetsAt = $values['resetsAt'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
