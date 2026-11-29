using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record PostTimingAt : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// When the post goes out, in UTC (ISO 8601). A time less than a minute ago publishes now.
    /// </summary>
    [JsonPropertyName("at")]
    public required DateTime At { get; set; }

    /// <summary>
    /// The IANA time zone the time was chosen in, such as `Europe/Paris`, which calendars show the post in. An offset such as `+01:00` is refused.
    /// </summary>
    [JsonPropertyName("timeZone")]
    public required string TimeZone { get; set; }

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
