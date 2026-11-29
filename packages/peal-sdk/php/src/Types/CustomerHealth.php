<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What needs attention in one of a partner's customers' workspaces. A section is null where the credential may not read it, and answers zeros when there is nothing to attend.
 */
class CustomerHealth extends JsonSerializableType
{
    /**
     * @var ?OverviewChannels $channels The workspace's channels that need attention. Null for a key without `channel:read`.
     */
    #[JsonProperty('channels')]
    public ?OverviewChannels $channels;

    /**
     * @var ?string $externalId The partner's own id for its customer. Null when it gave none.
     */
    #[JsonProperty('externalId')]
    public ?string $externalId;

    /**
     * @var string $id The workspace's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var ?OverviewInbox $inbox The workspace's inbox threads that wait for an answer. Null for a key without `engagement:read`.
     */
    #[JsonProperty('inbox')]
    public ?OverviewInbox $inbox;

    /**
     * @var string $name The workspace's name.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var ?OverviewPosts $posts The workspace's posts that need someone. Null for a key without `post:read`.
     */
    #[JsonProperty('posts')]
    public ?OverviewPosts $posts;

    /**
     * @param array{
     *   id: string,
     *   name: string,
     *   channels?: ?OverviewChannels,
     *   externalId?: ?string,
     *   inbox?: ?OverviewInbox,
     *   posts?: ?OverviewPosts,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channels = $values['channels'] ?? null;
        $this->externalId = $values['externalId'] ?? null;
        $this->id = $values['id'];
        $this->inbox = $values['inbox'] ?? null;
        $this->name = $values['name'];
        $this->posts = $values['posts'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
