<?php

namespace Peal\Posts\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class PostImport extends JsonSerializableType
{
    /**
     * @var ?string $idempotencyKey Any text of your choosing, 1 to 255 characters, such as a UUID, that makes the request safe to send again: within 24 hours, the same key with the same body answers what the first request made.
     */
    public ?string $idempotencyKey;

    /**
     * @var string $csv The CSV file, as text, 1000000 characters at most and 100 rows under its first line, which names the columns.
     */
    #[JsonProperty('csv')]
    public string $csv;

    /**
     * @var ?bool $dryRun True to check the file and make nothing. Left out, false.
     */
    #[JsonProperty('dryRun')]
    public ?bool $dryRun;

    /**
     * @param array{
     *   csv: string,
     *   idempotencyKey?: ?string,
     *   dryRun?: ?bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->idempotencyKey = $values['idempotencyKey'] ?? null;
        $this->csv = $values['csv'];
        $this->dryRun = $values['dryRun'] ?? null;
    }
}
