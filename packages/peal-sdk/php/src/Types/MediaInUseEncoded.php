<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * Posts or articles that are scheduled or publishing show the media, so it may not be deleted: `postIds` lists the posts, `articleIds` the articles. Take them back to draft, remove the media and schedule them again, or wait until they have gone out.
 */
class MediaInUseEncoded extends JsonSerializableType
{
    /**
     * @var value-of<MediaInUseEncodedTag> $tag The kind of object, always `MediaInUse`.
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
     * @var array<string> $postIds The ids of the posts scheduled or publishing that show the media.
     */
    #[JsonProperty('postIds'), ArrayType(['string'])]
    public array $postIds;

    /**
     * @var array<string> $articleIds The ids of the articles scheduled or publishing that show the media.
     */
    #[JsonProperty('articleIds'), ArrayType(['string'])]
    public array $articleIds;

    /**
     * @param array{
     *   tag: value-of<MediaInUseEncodedTag>,
     *   postIds: array<string>,
     *   articleIds: array<string>,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->tag = $values['tag'];
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->postIds = $values['postIds'];
        $this->articleIds = $values['articleIds'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
