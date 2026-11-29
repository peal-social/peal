<?php

namespace Peal\Automations\Feeds\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class FeedPreviewRequest extends JsonSerializableType
{
    /**
     * @var ?string $template What the feed's posts say: 1000 characters at most and not blank, where `{title}`, `{link}` and `{summary}` are replaced by the item's (a summary gives 280 characters at most). Filled to the longest an item may give, it must still fit a post. By default the title, a blank line and the link.
     */
    #[JsonProperty('template')]
    public ?string $template;

    /**
     * @var string $url The feed's address: a public HTTPS address, 2048 characters at most.
     */
    #[JsonProperty('url')]
    public string $url;

    /**
     * @param array{
     *   url: string,
     *   template?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->template = $values['template'] ?? null;
        $this->url = $values['url'];
    }
}
