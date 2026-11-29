<?php

namespace Peal\Media\Slideshows\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\ImageAspect;
use Peal\Core\Json\JsonProperty;
use Peal\Types\Slide;
use Peal\Core\Types\ArrayType;
use Peal\Types\SlideTransition;

class SlideshowRequest extends JsonSerializableType
{
    /**
     * @var value-of<ImageAspect> $aspect The video's aspect.
     */
    #[JsonProperty('aspect')]
    public string $aspect;

    /**
     * @var ?int $secondsPerSlide How long each slide shows, in whole seconds, from 2 to 10. Left out, the voice-over's length shared between the slides when there is one, else 4.
     */
    #[JsonProperty('secondsPerSlide')]
    public ?int $secondsPerSlide;

    /**
     * @var array<Slide> $slides The slides, in the order they show, 2 to 10.
     */
    #[JsonProperty('slides'), ArrayType([Slide::class])]
    public array $slides;

    /**
     * @var ?value-of<SlideTransition> $transition How each slide gives way to the next. Left out, `fade`.
     */
    #[JsonProperty('transition')]
    public ?string $transition;

    /**
     * @var ?string $voiceoverMediaId The id of a ready audio file of the workspace's library that plays from the first slide, cut at the last one's end. Left out, none.
     */
    #[JsonProperty('voiceoverMediaId')]
    public ?string $voiceoverMediaId;

    /**
     * @param array{
     *   aspect: value-of<ImageAspect>,
     *   slides: array<Slide>,
     *   secondsPerSlide?: ?int,
     *   transition?: ?value-of<SlideTransition>,
     *   voiceoverMediaId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->aspect = $values['aspect'];
        $this->secondsPerSlide = $values['secondsPerSlide'] ?? null;
        $this->slides = $values['slides'];
        $this->transition = $values['transition'] ?? null;
        $this->voiceoverMediaId = $values['voiceoverMediaId'] ?? null;
    }
}
