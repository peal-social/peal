<?php

namespace Peal\Media\Transcriptions\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class TranscriptionRequest extends JsonSerializableType
{
    /**
     * @var ?bool $saveAsDescription Whether to save the transcript as the file's description, when it fits one (`descriptionSaved` says whether it did).
     */
    #[JsonProperty('saveAsDescription')]
    public ?bool $saveAsDescription;

    /**
     * @param array{
     *   saveAsDescription?: ?bool,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->saveAsDescription = $values['saveAsDescription'] ?? null;
    }
}
