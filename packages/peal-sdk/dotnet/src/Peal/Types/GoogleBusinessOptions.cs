using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How a post goes out on a Google Business Profile location: its description is the post's text. An `event` or an `offer` needs `title`, `startsAt` and `endsAt`, on the location's own clock; only an `offer` takes `couponCode`, `redeemUrl` and `terms`.
/// </summary>
[Serializable]
public record GoogleBusinessOptions : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The button under a standard post or an event. An offer shows Google's own.
    /// </summary>
    [JsonPropertyName("callToAction")]
    public GoogleBusinessCallToAction? CallToAction { get; set; }

    /// <summary>
    /// The http or https address the button opens. Needed with every button except `call`, which takes none.
    /// </summary>
    [JsonPropertyName("callToActionUrl")]
    public string? CallToActionUrl { get; set; }

    /// <summary>
    /// An offer's code, usable in store or online.
    /// </summary>
    [JsonPropertyName("couponCode")]
    public string? CouponCode { get; set; }

    /// <summary>
    /// When an event or an offer ends, after `startsAt`, on the location's own clock, to the minute, as `2026-11-27T18:00`.
    /// </summary>
    [JsonPropertyName("endsAt")]
    public string? EndsAt { get; set; }

    /// <summary>
    /// What kind of post goes out. `standard` when left out.
    /// </summary>
    [JsonPropertyName("postType")]
    public GoogleBusinessPostType? PostType { get; set; }

    /// <summary>
    /// The http or https address an offer is redeemed at.
    /// </summary>
    [JsonPropertyName("redeemUrl")]
    public string? RedeemUrl { get; set; }

    /// <summary>
    /// When an event or an offer starts, on the location's own clock, to the minute, as `2026-11-27T09:00`.
    /// </summary>
    [JsonPropertyName("startsAt")]
    public string? StartsAt { get; set; }

    /// <summary>
    /// An offer's terms and conditions.
    /// </summary>
    [JsonPropertyName("terms")]
    public string? Terms { get; set; }

    /// <summary>
    /// An event's or an offer's name, 58 characters at most.
    /// </summary>
    [JsonPropertyName("title")]
    public string? Title { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
