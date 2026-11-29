<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A review link just made, with its address: give it to whoever reviews the post. It is not shown again.
 */
class CreatedReviewLink extends JsonSerializableType
{
    /**
     * @var ReviewLink $link The new link.
     */
    #[JsonProperty('link')]
    public ReviewLink $link;

    /**
     * @var string $token The link's secret, which its address ends with. Peal keeps only its hash, so it is never shown again.
     */
    #[JsonProperty('token')]
    public string $token;

    /**
     * @var string $url The page in the web app that shows the post. Give it to whoever reviews the post.
     */
    #[JsonProperty('url')]
    public string $url;

    /**
     * @param array{
     *   link: ReviewLink,
     *   token: string,
     *   url: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->link = $values['link'];
        $this->token = $values['token'];
        $this->url = $values['url'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
