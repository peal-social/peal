<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What Peal can do to a post once it is live on a platform: delete it, or replace its text.
 */
class LivePostCapabilities extends JsonSerializableType
{
    /**
     * @var bool $edit Whether Peal can replace the text of a post once it is live there. Not offered yet.
     */
    #[JsonProperty('edit')]
    public bool $edit;

    /**
     * @var ?value-of<LivePostBlocker> $editBlockedBy Why `edit` is false, when Peal knows.
     */
    #[JsonProperty('editBlockedBy')]
    public ?string $editBlockedBy;

    /**
     * @var bool $unpublish Whether Peal can delete a post from the platform once it is live there, every part of it.
     */
    #[JsonProperty('unpublish')]
    public bool $unpublish;

    /**
     * @var ?value-of<LivePostBlocker> $unpublishBlockedBy Why `unpublish` is false, when Peal knows.
     */
    #[JsonProperty('unpublishBlockedBy')]
    public ?string $unpublishBlockedBy;

    /**
     * @param array{
     *   edit: bool,
     *   unpublish: bool,
     *   editBlockedBy?: ?value-of<LivePostBlocker>,
     *   unpublishBlockedBy?: ?value-of<LivePostBlocker>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->edit = $values['edit'];
        $this->editBlockedBy = $values['editBlockedBy'] ?? null;
        $this->unpublish = $values['unpublish'];
        $this->unpublishBlockedBy = $values['unpublishBlockedBy'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
