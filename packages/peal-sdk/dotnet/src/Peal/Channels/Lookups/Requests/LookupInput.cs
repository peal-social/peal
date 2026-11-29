using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Channels;

[Serializable]
public record LookupInput
{
    /// <summary>
    /// The channel's id, as `channels.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string ChannelId { get; set; }

    /// <summary>
    /// The lookup's name, as `channels.lookups.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string Name { get; set; }

    /// <summary>
    /// The id of the Pinterest board whose sections are listed, as `pinterestBoards` answers it: digits. `pinterestBoardSections` needs it.
    /// </summary>
    [JsonPropertyName("boardId")]
    public string? BoardId { get; set; }

    /// <summary>
    /// The page to read, as the page before named it in `nextCursor`. 512 characters at most. Left out, the first page.
    /// </summary>
    [JsonPropertyName("cursor")]
    public string? Cursor { get; set; }

    /// <summary>
    /// The language titles come in, as a BCP 47 tag such as "fr" or "pt-BR".
    /// </summary>
    [JsonPropertyName("language")]
    public string? Language { get; set; }

    /// <summary>
    /// How many items a page holds, from 1 to 50. 25 when left out.
    /// </summary>
    [JsonPropertyName("limit")]
    public int? Limit { get; set; }

    /// <summary>
    /// A country, as two capital letters (ISO 3166-1 alpha-2). "US" when left out.
    /// </summary>
    [JsonPropertyName("regionCode")]
    public string? RegionCode { get; set; }

    /// <summary>
    /// The name in a LinkedIn page's address (linkedin.com/company/&lt;name&gt;): 1 to 100 characters, without spaces, /, ? or #.
    /// </summary>
    [JsonPropertyName("vanityName")]
    public string? VanityName { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
