<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * The rich-text editor's document: blocks of paragraphs, headings, lists, quotes, rules, code and images.
 */
class ArticleBody extends JsonSerializableType
{
    /**
     * @var array<mixed> $content The document's blocks, each with a `type`: `paragraph` and `heading` (`attrs.level` 2, 3 or 4) of inline `text` (with `marks`: `bold`, `italic`, `strike`, `code`, and `link` with `attrs.href` on http, https or mailto) and `hardBreak`; `bulletList` and `orderedList` (`attrs.start`) of `listItem`s; `blockquote`; `horizontalRule`; `codeBlock` of plain text; `image` with `attrs.mediaId`, a file of the workspace's library, and `attrs.alt`. Anything else is refused (ArticleRejected `bodyInvalid`).
     */
    #[JsonProperty('content'), ArrayType(['mixed'])]
    public array $content;

    /**
     * @var value-of<ArticleBodyType> $type Always `doc`.
     */
    #[JsonProperty('type')]
    public string $type;

    /**
     * @param array{
     *   content: array<mixed>,
     *   type: value-of<ArticleBodyType>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->content = $values['content'];
        $this->type = $values['type'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
