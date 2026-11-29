<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A request for a post to go out at a time, in a workspace where it needs an approval first, and what was decided: the record of who approved what, and when.
 */
class ApprovalRequest extends JsonSerializableType
{
    /**
     * @var ?ApprovalRequestDecision $decision Who decided, and when. Null until someone approves the post or asks for changes.
     */
    #[JsonProperty('decision')]
    public ?ApprovalRequestDecision $decision;

    /**
     * @var string $id The approval request's id. Send it back as `approvalId` to decide.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var string $postId The id of the post the approval is for.
     */
    #[JsonProperty('postId')]
    public string $postId;

    /**
     * @var DateTime $requestedAt When the approval was asked for, in UTC (ISO 8601).
     */
    #[JsonProperty('requestedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $requestedAt;

    /**
     * @var ?string $requestedBy The user id of the member who asked. Null when an API key did, and to whoever reads through a review link.
     */
    #[JsonProperty('requestedBy')]
    public ?string $requestedBy;

    /**
     * @var ?string $requestedByName The name of the member who asked. Null when an API key did, or when Peal no longer knows the member.
     */
    #[JsonProperty('requestedByName')]
    public ?string $requestedByName;

    /**
     * @var value-of<ApprovalOrigin> $requestedVia How whoever asked reached Peal.
     */
    #[JsonProperty('requestedVia')]
    public string $requestedVia;

    /**
     * @var PostSchedule $schedule The time asked for, with the time zone it was chosen in.
     */
    #[JsonProperty('schedule')]
    public PostSchedule $schedule;

    /**
     * @var value-of<ApprovalStatus> $status Where the request stands.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @var string $subjectHash A fingerprint (SHA-256, in hex) of what the post said when the approval was asked for: its text, its media and their alt text, its channels and its options on each. Send it back with `id` to decide.
     */
    #[JsonProperty('subjectHash')]
    public string $subjectHash;

    /**
     * @param array{
     *   id: string,
     *   postId: string,
     *   requestedAt: DateTime,
     *   requestedVia: value-of<ApprovalOrigin>,
     *   schedule: PostSchedule,
     *   status: value-of<ApprovalStatus>,
     *   subjectHash: string,
     *   decision?: ?ApprovalRequestDecision,
     *   requestedBy?: ?string,
     *   requestedByName?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->decision = $values['decision'] ?? null;
        $this->id = $values['id'];
        $this->postId = $values['postId'];
        $this->requestedAt = $values['requestedAt'];
        $this->requestedBy = $values['requestedBy'] ?? null;
        $this->requestedByName = $values['requestedByName'] ?? null;
        $this->requestedVia = $values['requestedVia'];
        $this->schedule = $values['schedule'];
        $this->status = $values['status'];
        $this->subjectHash = $values['subjectHash'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
