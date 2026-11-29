<?php

namespace Peal\Media\Slideshows\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class EditRenderRequest extends JsonSerializableType
{
    /**
     * @var array<string, mixed> $edit The edit, a JSON object in the composition service's Edit format (https://shotstack.io/docs/api/#tocs_edit). The server checks it against that service's schema and Peal's rules.
     */
    #[JsonProperty('edit'), ArrayType(['string' => 'mixed'])]
    public array $edit;

    /**
     * @param array{
     *   edit: array<string, mixed>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->edit = $values['edit'];
    }
}
