<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How a post goes out on a Pinterest account, as a Pin: its description is the post's text, and its alt text the first file's. Scheduling needs `boardId`.
 */
class PinterestOptions extends JsonSerializableType
{
    /**
     * @var ?string $boardId The id of the board the Pin is saved to, as the `pinterestBoards` lookup answers it: digits. Needed to schedule.
     */
    #[JsonProperty('boardId')]
    public ?string $boardId;

    /**
     * @var ?string $boardSectionId The id of a section of that board, as the `pinterestBoardSections` lookup answers it.
     */
    #[JsonProperty('boardSectionId')]
    public ?string $boardSectionId;

    /**
     * @var ?int $coverSecond The second of a video its cover is taken at. 0, the first frame, when left out; the last frame when the video is shorter.
     */
    #[JsonProperty('coverSecond')]
    public ?int $coverSecond;

    /**
     * @var ?string $dominantColor The colour Pinterest shows while the image loads, as "#6E7874".
     */
    #[JsonProperty('dominantColor')]
    public ?string $dominantColor;

    /**
     * @var ?string $link Where people land when they click the Pin: an http or https address of 2048 characters at most.
     */
    #[JsonProperty('link')]
    public ?string $link;

    /**
     * @var ?string $title The Pin's title, 100 characters at most.
     */
    #[JsonProperty('title')]
    public ?string $title;

    /**
     * @param array{
     *   boardId?: ?string,
     *   boardSectionId?: ?string,
     *   coverSecond?: ?int,
     *   dominantColor?: ?string,
     *   link?: ?string,
     *   title?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->boardId = $values['boardId'] ?? null;
        $this->boardSectionId = $values['boardSectionId'] ?? null;
        $this->coverSecond = $values['coverSecond'] ?? null;
        $this->dominantColor = $values['dominantColor'] ?? null;
        $this->link = $values['link'] ?? null;
        $this->title = $values['title'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
