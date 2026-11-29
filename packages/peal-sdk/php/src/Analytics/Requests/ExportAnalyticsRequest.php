<?php

namespace Peal\Analytics\Requests;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Types\AnalyticsExportFormat;
use Peal\Types\AnalyticsExportKind;

class ExportAnalyticsRequest extends JsonSerializableType
{
    /**
     * @var ?string $days The range as a number of days ending today in `timeZone`: 7, 30 or 90. Give it, or `from` and `to`.
     */
    public ?string $days;

    /**
     * @var ?DateTime $from The range's first day, YYYY-MM-DD, with `to`: at most 366 days, both included.
     */
    public ?DateTime $from;

    /**
     * @var string $timeZone The IANA time zone the days run in, such as Europe/Paris.
     */
    public string $timeZone;

    /**
     * @var ?DateTime $to The range's last day, YYYY-MM-DD, included.
     */
    public ?DateTime $to;

    /**
     * @var ?value-of<AnalyticsExportFormat> $format How the file is written: `csv` (the default), RFC 4180 with a header line first, or `json`, one JSON object a line.
     */
    public ?string $format;

    /**
     * @var value-of<AnalyticsExportKind> $kind What the file lists: `posts`, each post published in the range on each channel with its latest counts; `accounts`, each channel's account day by day.
     */
    public string $kind;

    /**
     * @param array{
     *   timeZone: string,
     *   kind: value-of<AnalyticsExportKind>,
     *   days?: ?string,
     *   from?: ?DateTime,
     *   to?: ?DateTime,
     *   format?: ?value-of<AnalyticsExportFormat>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->days = $values['days'] ?? null;
        $this->from = $values['from'] ?? null;
        $this->timeZone = $values['timeZone'];
        $this->to = $values['to'] ?? null;
        $this->format = $values['format'] ?? null;
        $this->kind = $values['kind'];
    }
}
