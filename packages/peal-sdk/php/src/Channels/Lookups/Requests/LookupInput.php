<?php

namespace Peal\Channels\Lookups\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class LookupInput extends JsonSerializableType
{
    /**
     * @var ?string $boardId The id of the Pinterest board whose sections are listed, as `pinterestBoards` answers it: digits. `pinterestBoardSections` needs it.
     */
    #[JsonProperty('boardId')]
    public ?string $boardId;

    /**
     * @var ?string $cursor The page to read, as the page before named it in `nextCursor`. 512 characters at most. Left out, the first page.
     */
    #[JsonProperty('cursor')]
    public ?string $cursor;

    /**
     * @var ?string $language The language titles come in, as a BCP 47 tag such as "fr" or "pt-BR".
     */
    #[JsonProperty('language')]
    public ?string $language;

    /**
     * @var ?int $limit How many items a page holds, from 1 to 50. 25 when left out.
     */
    #[JsonProperty('limit')]
    public ?int $limit;

    /**
     * @var ?string $regionCode A country, as two capital letters (ISO 3166-1 alpha-2). "US" when left out.
     */
    #[JsonProperty('regionCode')]
    public ?string $regionCode;

    /**
     * @var ?string $vanityName The name in a LinkedIn page's address (linkedin.com/company/<name>): 1 to 100 characters, without spaces, /, ? or #.
     */
    #[JsonProperty('vanityName')]
    public ?string $vanityName;

    /**
     * @param array{
     *   boardId?: ?string,
     *   cursor?: ?string,
     *   language?: ?string,
     *   limit?: ?int,
     *   regionCode?: ?string,
     *   vanityName?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->boardId = $values['boardId'] ?? null;
        $this->cursor = $values['cursor'] ?? null;
        $this->language = $values['language'] ?? null;
        $this->limit = $values['limit'] ?? null;
        $this->regionCode = $values['regionCode'] ?? null;
        $this->vanityName = $values['vanityName'] ?? null;
    }
}
