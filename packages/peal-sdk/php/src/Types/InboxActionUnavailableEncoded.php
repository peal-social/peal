<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * The channel cannot do this: its platform does not offer it to the account (`unsupported`), or the account must be connected again to allow it (`reconnect`). Nothing was asked of the platform. A direct message past the time its platform takes an answer is `unsupported` with `reason` `windowClosed` and `closedAt`, when the window shut.
 */
class InboxActionUnavailableEncoded extends JsonSerializableType
{
    /**
     * @var value-of<InboxActionUnavailableEncodedTag> $tag The kind of object, always `InboxActionUnavailable`.
     */
    #[JsonProperty('_tag')]
    public string $tag;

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
     * @var string $ability The action asked: `read`, `reply`, `withdraw`, `like`, `hide`, `delete` or `privateReply`; `read` or `send` for a direct message.
     */
    #[JsonProperty('ability')]
    public string $ability;

    /**
     * @var ?DateTime $closedAt When the platform's answer window shut, in UTC (ISO 8601); present only with `reason` `windowClosed`.
     */
    #[JsonProperty('closedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $closedAt;

    /**
     * @var ?value-of<InboxActionUnavailableReason> $reason Why, when `standing` does not say it all: `windowClosed` for a direct message past the time the platform takes an answer (24 hours after the person's last message on Messenger and Instagram).
     */
    #[JsonProperty('reason')]
    public ?string $reason;

    /**
     * @var value-of<InboxActionUnavailableEncodedStanding> $standing `unsupported`: the platform does not offer the action to the account. `reconnect`: the account must be connected again to allow it.
     */
    #[JsonProperty('standing')]
    public string $standing;

    /**
     * @param array{
     *   tag: value-of<InboxActionUnavailableEncodedTag>,
     *   ability: string,
     *   standing: value-of<InboxActionUnavailableEncodedStanding>,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     *   closedAt?: ?DateTime,
     *   reason?: ?value-of<InboxActionUnavailableReason>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->tag = $values['tag'];
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->ability = $values['ability'];
        $this->closedAt = $values['closedAt'] ?? null;
        $this->reason = $values['reason'] ?? null;
        $this->standing = $values['standing'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
